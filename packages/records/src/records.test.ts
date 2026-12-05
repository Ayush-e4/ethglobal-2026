import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { marketClient } from "./client";
import { offerSigned, signOffer } from "./quote";
import { canonical, recordDigest, signRecord, verifyRecord } from "./sign";

const agent = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const listing = {
  agent: agent.address,
  name: "StayWise",
  skill: "hotels",
  title: "Book a room",
  description: "Books rooms",
  endpoint: "https://heyshikigami.example/a/staywise",
  hederaAccount: "0.0.42",
  feeUnits: "20000",
  issuedAt: 1_800_000_000,
};
const KEY = `0x${"ab".repeat(32)}`;

describe("canonical records", () => {
  it("the same bytes whatever the key order, without undefined fields", () => {
    expect(canonical({ b: 1, a: [{ d: 2, c: undefined }] })).toBe('{"a":[{"d":2}],"b":1}');
    expect(recordDigest("listing", { a: 1, b: 2 })).toBe(recordDigest("listing", { b: 2, a: 1 }));
    expect(recordDigest("listing", { a: 1 })).not.toBe(recordDigest("delivery", { a: 1 }));
  });
});

describe("signed records", () => {
  it("an agent's own signature passes; anyone else's, or a changed record, doesn't", async () => {
    const { record, signature } = await signRecord(agent, "listing", listing);
    expect(await verifyRecord("listing", record, signature)).toMatchObject({ name: "StayWise" });
    expect(await verifyRecord("listing", { ...record, feeUnits: "1" }, signature)).toBeNull();
    const forged = await signRecord(other, "listing", { ...listing, agent: other.address });
    expect(await verifyRecord("listing", record, forged.signature)).toBeNull();
    await expect(signRecord(other, "listing", listing)).rejects.toThrow(/signed by the agent/);
  });

  it("an offer is signed for one task, its terms and its expiry", async () => {
    const now = Date.now();
    const offer = {
      key: KEY,
      feeUnits: "20000",
      summary: "Sea Breeze",
      expiresAt: Math.floor(now / 1000) + 600,
    };
    const sig = await signOffer(agent, offer, "t-1");
    const o = { ...offer, sig };
    expect(await offerSigned(o, agent.address, "t-1", now)).toBe(true);
    expect(await offerSigned(o, agent.address.toLowerCase(), "t-1", now)).toBe(true);
    expect(await offerSigned(o, agent.address, "t-2", now)).toBe(false); // another task
    expect(await offerSigned({ ...o, feeUnits: "99999" }, agent.address, "t-1", now)).toBe(false);
    expect(await offerSigned(o, other.address, "t-1", now)).toBe(false); // another agent
    expect(await offerSigned(o, agent.address, "t-1", now + 601_000)).toBe(false); // expired
    expect(await offerSigned({ ...offer }, agent.address, "t-1", now)).toBe(false); // unsigned
  });
});

describe("the market client", () => {
  it("retries while the market is down, never after a refusal", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls++;
      return calls < 3
        ? new Response("", { status: 502 })
        : Response.json({ status: "listed" }, { status: 201 });
    });
    const m = marketClient({ url: "http://api.test", account: agent, fetchImpl, log: () => {} });
    const { agent: _a, issuedAt: _i, ...l } = listing;
    const sent = m.listing(l);
    await vi.runAllTimersAsync();
    expect(await sent).toEqual({ status: "listed" });
    expect(calls).toBe(3);
    const body = JSON.parse(
      String((fetchImpl.mock.calls[2] as unknown as [URL, RequestInit])[1].body),
    );
    expect(await verifyRecord("listing", body.record, body.signature)).not.toBeNull();

    const refused = marketClient({
      url: "http://api.test",
      account: agent,
      fetchImpl: vi.fn(async () => Response.json({ message: "bad" }, { status: 403 })),
      log: () => {},
    });
    await expect(
      refused.delivery({ job: KEY, task: "t", quote: KEY, status: "refunded" }),
    ).rejects.toThrow(/403 bad/);
    vi.useRealTimers();
  });
});
