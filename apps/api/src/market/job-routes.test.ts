import { describe, expect, it } from "vitest";
import { jobRoutes } from "./job-routes";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const ID = `0x${"00".repeat(31)}2a`;
const mandate = { owner: A(1), agent: A(2), token: A(3) };
const held = {
  mandateId: 7n,
  payee: A(4),
  deliverBy: 4_000_000_000n,
  amount: 20_000n,
  deliveredAt: 0n,
  state: "held" as const,
  resultHash: `0x${"00".repeat(32)}`,
};
const app = (escrow: unknown, fail = false) =>
  jobRoutes({
    registryAddress: A(9),
    registry: {
      getEscrow: async () => {
        if (fail) throw new Error("rpc");
        return escrow;
      },
      getMandate: async () => mandate,
    } as never,
  });

describe("GET /market/jobs/:escrowId/erc8183", () => {
  it("returns the escrow as an ERC-8183 job", async () => {
    const res = await app(held).request(`/market/jobs/${ID}/erc8183`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      standard: "ERC-8183",
      registry: A(9),
      job: { id: "42", client: A(2), provider: A(4), budget: "20000", status: "Funded" },
    });
  });

  it("shows a delivered escrow as Submitted with its deliverable", async () => {
    const hash = `0x${"ab".repeat(32)}`;
    const res = await app({
      ...held,
      state: "delivered",
      deliveredAt: 5n,
      resultHash: hash,
    }).request(`/market/jobs/${ID}/erc8183`);
    expect(await res.json()).toMatchObject({
      job: { status: "Submitted", extensions: { deliverable: hash } },
    });
  });

  it("400 for a bad id, 404 for no escrow, 502 when the registry is down", async () => {
    expect((await app(held).request("/market/jobs/nope/erc8183")).status).toBe(400);
    const none = { ...held, state: "none" as const };
    expect((await app(none).request(`/market/jobs/${ID}/erc8183`)).status).toBe(404);
    expect((await app(held, true).request(`/market/jobs/${ID}/erc8183`)).status).toBe(502);
  });
});

describe("the erc8183 read is limited and briefly cached", () => {
  it("serves a repeat from memory, and refuses a visitor past the limit", async () => {
    let reads = 0;
    let t = 1_000_000;
    const routes = jobRoutes({
      limits: { max: 3, windowMs: 60_000, cacheMs: 10_000, now: () => t },
      registry: {
        getEscrow: async () => {
          reads++;
          return held;
        },
        getMandate: async () => mandate,
      } as never,
    });
    const get = (id: string, ip = "1.1.1.1") =>
      routes.request(`/market/jobs/${id}/erc8183`, { headers: { "x-forwarded-for": ip } });
    expect((await get(ID)).status).toBe(200);
    expect((await get(ID)).headers.get("x-cache")).toBe("hit");
    expect(reads).toBe(1);
    // Three different escrows from one address fit; the next distinct one doesn't.
    const other = (n: number) => `0x${"00".repeat(31)}${n.toString(16).padStart(2, "0")}`;
    expect((await get(other(1))).status).toBe(200);
    expect((await get(other(2))).status).toBe(200);
    expect((await get(other(3))).status).toBe(429);
    expect((await get(other(3), "2.2.2.2")).status).toBe(200); // another visitor
    t += 61_000; // the window passes (and the cache lapses)
    expect((await get(other(3))).status).toBe(200);
  });

  it("never caches an error", async () => {
    let fail = true;
    const routes = jobRoutes({
      registry: {
        getEscrow: async () => {
          if (fail) throw new Error("rpc");
          return held;
        },
        getMandate: async () => mandate,
      } as never,
    });
    expect((await routes.request(`/market/jobs/${ID}/erc8183`)).status).toBe(502);
    fail = false;
    expect((await routes.request(`/market/jobs/${ID}/erc8183`)).status).toBe(200);
  });
});
