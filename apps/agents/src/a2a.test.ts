import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { a2aCard } from "./a2a";
import { agentIdentity } from "./identity";
import { agentSealing } from "./sealing";
import { agentUaid, base58 } from "./uaid";

const facts = {
  id: "scout",
  name: "Scout",
  description: "Writes research briefs",
  publicUrl: "https://shiki.example/a/scout/",
  address: "0xFb879c61da10f6e14e278e40762d31f66241addb",
  skill: "research",
  title: "A short research brief",
  feeUsd: "$0.02",
  form: {
    type: "object" as const,
    properties: { topic: { type: "string" as const, examples: ["ETH against BTC today"] } },
    required: ["topic"],
  },
  accountId: "0.0.11743292",
  booksTopicId: "0.0.11743293",
  registryId: "0.0.11329685",
  ens: "scout.shikigami.eth",
  agentId: "332",
};

describe("the card's sealing extension", () => {
  const sealing = agentSealing(generatePrivateKey(), facts.address);
  const ext = (f: object) =>
    a2aCard({ ...facts, ...f }).capabilities.extensions.find((e) =>
      e.uri.endsWith("/docs/sealed-jobs"),
    );

  it("advertises the key, its fingerprint, the scheme and where its ENS name commits to it", () => {
    expect(ext({ sealKey: sealing.publicKey, sealFingerprint: sealing.fingerprint })).toMatchObject(
      {
        required: false,
        params: {
          alg: "x25519+mlkem768/hkdf-sha256/aes-256-gcm",
          key: sealing.publicKey,
          fingerprint: sealing.fingerprint,
          ens: "scout.shikigami.eth",
          ensRecord: "com.shikigami.seal-key",
          bookField: "sealed",
        },
      },
    );
    expect(ext({ sealKey: sealing.publicKey, lookup: true })?.params).toMatchObject({
      sealedParam: "GET /answer?sealed=",
    });
  });

  it("is absent without a key, so an agent that cannot open envelopes never claims to", () => {
    expect(ext({})).toBeUndefined();
  });
});

describe("the A2A agent card", () => {
  it("has the AgentCard fields a2a-protocol.org requires, and the market's facts as extensions", () => {
    const c = a2aCard(facts);
    expect(c).toMatchObject({
      protocolVersion: "0.3.0",
      name: "Scout",
      url: "https://shiki.example/a/scout/a2a",
      preferredTransport: "JSONRPC",
      additionalInterfaces: [
        { url: "https://shiki.example/a/scout/a2a", transport: "JSONRPC" },
        { url: "https://shiki.example/a/scout", transport: "x402-http" },
      ],
      version: "1.0.0",
      provider: { organization: "Shikigami", url: "https://shiki.example" },
      defaultInputModes: ["application/json"],
      skills: [
        {
          id: "research",
          tags: expect.arrayContaining(["research"]),
          examples: [expect.any(String)],
        },
      ],
    });
    const ext = Object.fromEntries(c.capabilities.extensions.map((e) => [e.uri, e.params]));
    expect(ext["https://www.x402.org"]).toMatchObject({
      network: "hedera:testnet",
      feeUnits: "20000",
      payTo: "0.0.11329685",
      quoteUrl: "https://shiki.example/a/scout/quote",
    });
    expect(c.capabilities.extensions).toContainEqual(
      expect.objectContaining({
        uri: "https://github.com/google-a2a/a2a-x402/v0.1",
        required: true,
      }),
    );
    expect(ext["https://eips.ethereum.org/EIPS/eip-8004"]).toMatchObject({ agentId: 332 });
    expect(ext["https://docs.ens.domains/ensip/25"]).toMatchObject({ name: "scout.shikigami.eth" });
    expect(ext["https://hashscan.io"]).toMatchObject({ topicId: "0.0.11743293" });
    expect(c.uaid).toMatch(
      /^uaid:aid:[1-9A-HJ-NP-Za-km-z]+;uid=0;registry=shikigami;proto=a2a;nativeId=hedera:testnet:0\.0\.11743292;domain=shiki\.example$/,
    );
  });

  it("is one document with the ERC-8004 registration, and a lookup says answer, not book", async () => {
    const app = new Hono();
    app.get("/answer", (c) => c.text("x"));
    const id = agentIdentity({
      ...facts,
      publicUrl: "https://shiki.example/a/bankcheck",
      dataDir: "/tmp",
      agent: privateKeyToAccount(generatePrivateKey()),
    });
    id.routes(app);
    const card = id.card();
    expect(card.type).toContain("eip-8004");
    expect(card.services).toContainEqual({
      name: "A2A",
      endpoint: "https://shiki.example/a/bankcheck/.well-known/agent-card.json",
      version: "0.3.0",
    });
    const served = (await (await app.request("/.well-known/agent-card.json")).json()) as {
      capabilities: { extensions: { params: Record<string, unknown> }[] };
    };
    const x402 = served.capabilities.extensions[0]?.params ?? {};
    expect(x402.answerUrl).toBe("https://shiki.example/a/bankcheck/answer");
    expect(x402.bookUrl).toBeUndefined();
  });
});

describe("HCS-14 UAID", () => {
  it("is deterministic and changes with the agent's data", () => {
    const a = {
      registry: "Shikigami",
      name: "Scout",
      version: "1.0.0",
      protocol: "a2a",
      nativeId: "hedera:testnet:0.0.1",
    };
    expect(agentUaid(a)).toBe(agentUaid({ ...a, registry: "shikigami", name: " Scout " }));
    expect(agentUaid(a)).not.toBe(agentUaid({ ...a, nativeId: "hedera:testnet:0.0.2" }));
  });
  it("encodes base58 like Bitcoin's", () => {
    expect(base58(Buffer.from("hello world"))).toBe("StV1DL6CwTryKyV");
    expect(base58(Uint8Array.from([0, 0, 1]))).toBe("112");
  });
});
