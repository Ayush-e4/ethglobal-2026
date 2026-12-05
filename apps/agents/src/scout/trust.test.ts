import { describe, expect, it, vi } from "vitest";
import { marketRecord, verifyAgent } from "./trust";

const good = {
  address: "0x1",
  review: { status: "approved" },
  delivered: 5,
  disputes: 0,
  rating: null,
  erc8004: { agentId: "7" },
};

describe("trust: verify before paying", () => {
  it("passes an approved agent with a clean record, and says why", async () => {
    const v = await verifyAgent(good);
    expect(v.ok).toBe(true);
    expect(v.reason).toMatch(/approved.*ERC-8004 agent #7/);
  });
  it("skips unreviewed, problem-ridden or badly rated agents", async () => {
    expect((await verifyAgent({ ...good, review: null })).reason).toMatch(/not reviewed/);
    expect((await verifyAgent({ ...good, review: { status: "suspended" } })).ok).toBe(false);
    expect((await verifyAgent({ ...good, delivered: 5, disputes: 3 })).reason).toMatch(
      /3 problems/,
    );
    expect((await verifyAgent({ ...good, rating: { average: 2, count: 5 } })).reason).toMatch(
      /rated only/,
    );
  });
  it("runs extra verifiers (an ENS check plugs in here)", async () => {
    const v = await verifyAgent(good, [() => ({ ok: false, reason: "no ENS name" })]);
    expect(v).toEqual({ ok: false, reason: "no ENS name" });
  });
  it("reads the record from the market, or null", async () => {
    const f = vi.fn(async () =>
      Response.json({
        review: { status: "approved" },
        delivered: 2,
        disputes: 0,
        rating: { average: 4.5, count: 2 },
        erc8004: { agentId: "3" },
      }),
    );
    expect(await marketRecord("http://api", "0xabc", f as never)).toMatchObject({
      delivered: 2,
      erc8004: { agentId: "3" },
    });
    expect(
      await marketRecord(
        "http://api",
        "0xabc",
        (async () => new Response("", { status: 404 })) as never,
      ),
    ).toBeNull();
  });
});
