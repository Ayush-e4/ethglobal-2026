import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentFetchError, agentFetch, agentFetcher } from "./agent-fetch";
import { isBlockedAddress } from "./ip-policy";

describe("which addresses an agent may never point us at", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00:ec2::254",
    "fc00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "64:ff9b::7f00:1",
    "not-an-ip",
  ])("%s is refused", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:808:808"])(
    "%s is public",
    (ip) => expect(isBlockedAddress(ip)).toBe(false),
  );
});

const strict = { allowLocal: false, lookup: async () => ["93.184.216.34"] };
const ok = async () => ({ status: 200, headers: new Headers(), body: Buffer.from("{}") });

describe("agentFetch, as in production", () => {
  it("refuses http, credentials, and other origins", async () => {
    await expect(agentFetch("http://agent.example/x", {}, strict)).rejects.toThrow(AgentFetchError);
    await expect(agentFetch("https://u:p@agent.example/x", {}, strict)).rejects.toThrow(
      /credentials/,
    );
    await expect(
      agentFetch(
        "https://evil.example/jobs/1",
        { sameOriginAs: "https://agent.example/a/x" },
        strict,
      ),
    ).rejects.toThrow(/own address/);
  });

  it("refuses a name that resolves to a private or metadata address, any one of its answers", async () => {
    for (const bad of ["127.0.0.1", "169.254.169.254", "::ffff:10.0.0.1"]) {
      await expect(
        agentFetch(
          "https://agent.example/x",
          {},
          { ...strict, lookup: async () => ["93.184.216.34", bad], transport: ok },
        ),
      ).rejects.toThrow(/not allowed/);
    }
    await expect(
      agentFetch(
        "https://agent.example/x",
        {},
        { ...strict, lookup: async () => [], transport: ok },
      ),
    ).rejects.toThrow(/not allowed/);
  });

  it("refuses an address written as an IP", async () => {
    await expect(
      agentFetch("https://169.254.169.254/latest", {}, { ...strict, transport: ok }),
    ).rejects.toThrow();
    await expect(agentFetch("https://[::1]/x", {}, { ...strict, transport: ok })).rejects.toThrow();
  });

  it("passes a public name through, and keeps the origin it was told", async () => {
    const res = await agentFetch(
      "https://heyshikigami.duckdns.org/a/stay/jobs/1",
      { sameOriginAs: "https://heyshikigami.duckdns.org/a/stay" },
      { ...strict, transport: ok },
    );
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({});
  });

  it("treats any redirect as an error", async () => {
    const redirect = async () => ({
      status: 302,
      headers: new Headers({ location: "http://169.254.169.254/" }),
      body: new Uint8Array(),
    });
    await expect(
      agentFetch("https://agent.example/x", {}, { ...strict, transport: redirect }),
    ).rejects.toThrow(/redirect/);
  });
});

describe("agentFetch against a real local server (development)", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/redirect") return void res.writeHead(302, { location: "/ok" }).end();
      if (req.url === "/big") return void res.end(Buffer.alloc(2000, 97));
      res.setHeader("content-type", "application/json").end('{"hi":1}');
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  it("reaches a local agent when development allows it, and still refuses it in production mode", async () => {
    const dev = { allowLocal: true };
    expect(await (await agentFetch(`${base}/ok`, {}, dev)).json()).toEqual({ hi: 1 });
    await expect(agentFetch(`${base}/ok`, {}, { allowLocal: false })).rejects.toThrow(
      AgentFetchError,
    );
  });

  it("never follows a redirect, and caps the reply's size", async () => {
    const dev = { allowLocal: true };
    await expect(agentFetch(`${base}/redirect`, {}, dev)).rejects.toThrow(/redirect/);
    await expect(agentFetch(`${base}/big`, { maxBytes: 1000 }, dev)).rejects.toThrow(/too big/);
    expect((await agentFetch(`${base}/big`, { maxBytes: 5000 }, dev)).status).toBe(200);
  });

  it("still never reaches the cloud metadata address, even in development", async () => {
    await expect(
      agentFetch("http://169.254.169.254/latest", {}, { allowLocal: true }),
    ).rejects.toThrow();
  });

  it("works as a fetch for the payment wrapper, which hands it a Request", async () => {
    const f = agentFetcher({ allowLocal: true }, base);
    const res = await f(new Request(`${base}/ok`, { method: "POST", body: "x" }));
    expect(res.status).toBe(200);
    await expect(f(new Request("http://127.0.0.2:1/ok"))).rejects.toThrow(/own address/);
  });

  it("takes a Request from another realm too (instanceof fails there)", async () => {
    const f = agentFetcher({ allowLocal: true }, base);
    const real = new Request(`${base}/ok`, { method: "POST", body: "x" });
    // A look-alike, as a bundled fetch implementation would build it: not this realm's Request.
    const foreign = {
      url: real.url,
      method: real.method,
      headers: real.headers,
      body: real.body,
      signal: real.signal,
      clone: () => real.clone(),
    };
    const res = await f(foreign as unknown as Request);
    expect(res.status).toBe(200);
  });
});
