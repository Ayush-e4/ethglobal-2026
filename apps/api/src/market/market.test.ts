import { signOffer } from "@app/records";
import { encodePaymentRequiredHeader } from "@x402/core/http";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSession } from "../auth/session";
import type { Market, MarketAgent } from "../concierge/market";
import type { Db } from "../db/client";
import { users } from "../db/schema";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { checkAgent, sampleInput } from "./checks";
import { agentReviewService } from "./reviews";
import { listMessage, marketRoutes } from "./routes";

const REGISTRY = "0.0.11329685";
const key = privateKeyToAccount(generatePrivateKey());
const AGENT = key.address;
const QUOTE = `0x${"ab".repeat(32)}`;
const FORM = {
  type: "object" as const,
  properties: {
    from: { type: "string" as const, format: "iata" as const, examples: ["BOM"] },
    to: { type: "string" as const, format: "iata" as const, examples: ["GOI"] },
    date: { type: "string" as const, format: "date" as const, examples: ["2020-01-01"] },
    back: { type: "string" as const, format: "date" as const },
    adults: { type: "integer" as const, minimum: 1 },
  },
  required: ["from", "to", "date", "back", "adults"],
};
const agent: MarketAgent = {
  name: "Testy",
  skill: "flights",
  description: "Test agent",
  agent: AGENT,
  endpoint: "https://agent.example",
  feeUnits: "30000",
  kind: "booking",
  form: FORM,
  delivered: 4,
  disputes: 0,
};

/**
 * A fake agent server: up, quoting one offer (signed with the agent's key unless `unsigned`, or
 * by `signer`), asking for payment with these escrow terms.
 */
function fakeAgent(
  terms: Partial<{
    payTo: string;
    payee: string;
    amount: string;
    undo: number;
    review: number;
  }> = {},
  up = true,
  o: { unsigned?: boolean; signer?: typeof key } = {},
) {
  const t = { payTo: REGISTRY, payee: AGENT, amount: "30000", undo: 60, review: 900, ...terms };
  return vi.fn(async (url: URL | string) => {
    const u = new URL(String(url));
    const path = u.pathname;
    if (path === "/health")
      return up ? Response.json({ ok: true }) : new Response("", { status: 503 });
    if (path === "/quote") {
      const offer = {
        key: QUOTE,
        title: "Air India",
        summary: "Air India · BOM → GOI",
        feeUnits: "30000",
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      };
      const task = u.searchParams.get("task") ?? "";
      const sig = o.unsigned ? undefined : await signOffer(o.signer ?? key, offer, task);
      return Response.json({ offers: [{ ...offer, sig }] });
    }
    const header = encodePaymentRequiredHeader({
      x402Version: 2,
      resource: { url: "https://agent.example/book", description: "", mimeType: "" },
      accepts: [
        {
          scheme: "exact",
          network: "hedera:testnet",
          amount: t.amount,
          asset: "0.0.429274",
          payTo: t.payTo,
          maxTimeoutSeconds: 300,
          extra: {
            escrow: {
              payee: t.payee,
              undoSeconds: t.undo,
              deliverWithinSeconds: 1800,
              reviewSeconds: t.review,
            },
          },
        },
      ],
    } as never);
    return new Response("{}", { status: 402, headers: { "payment-required": header } });
  });
}
afterEach(() => vi.unstubAllGlobals());

describe("checking an agent like a buyer would", () => {
  it("asks a sample job from its own form: examples, dates ahead, the second after the first", () => {
    const s = sampleInput(FORM, new Date("2026-11-06T00:00:00Z"));
    expect(s).toEqual({
      from: "BOM",
      to: "GOI",
      date: "2026-12-06",
      back: "2026-12-08",
      adults: 1,
    });
  });

  it("passes a good agent", async () => {
    const checks = await checkAgent(agent, {
      registryId: REGISTRY,
      fetchImpl: fakeAgent() as never,
    });
    expect(checks.map((c) => [c.id, c.ok])).toEqual([
      ["secure", true],
      ["reachable", true],
      ["quotes", true],
      ["signed", true],
      ["terms", true],
      ["record", true],
    ]);
  });

  it.each([
    ["the fee goes elsewhere", { payTo: "0.0.666" }, /doesn't go into our escrow/],
    [
      "the escrow pays someone else",
      { payee: "0x000000000000000000000000000000000000dEaD" },
      /pays someone else/,
    ],
    ["no real undo window", { undo: 5 }, /undo window is under 30 s/],
    ["no review window", { review: 60 }, /review window is under 10 minutes/],
    ["a bigger fee than listed", { amount: "900000" }, /other than its fee plus the quoted price/],
  ])("fails when %s", async (_, terms, why) => {
    const checks = await checkAgent(agent, {
      registryId: REGISTRY,
      fetchImpl: fakeAgent(terms) as never,
    });
    const t = checks.find((c) => c.id === "terms");
    expect(t?.ok).toBe(false);
    expect(t?.note).toMatch(why);
  });

  it("lets an agent that prices each quote quote under its listed fee, never over it", async () => {
    const pass = async (feeUnits: string) =>
      (
        await checkAgent(
          { ...agent, feeUnits },
          { registryId: REGISTRY, fetchImpl: fakeAgent() as never },
        )
      ).filter((c) => !c.ok);
    expect(await pass("40000")).toEqual([]); // quotes 30000 under a 40000 ceiling
    const over = await pass("20000"); // quotes 30000 over a 20000 listing
    expect(over.map((c) => c.id)).toEqual(["signed"]);
    expect(over[0]?.note).toMatch(/above its listing/);
  });

  it("fails offers its key didn't sign, plain http, and too many reported problems", async () => {
    const checks = await checkAgent(
      { ...agent, endpoint: "http://agent.example", disputes: 4, delivered: 5 },
      { registryId: REGISTRY, fetchImpl: fakeAgent({}, true, { unsigned: true }) as never },
    );
    const failed = checks.filter((c) => !c.ok).map((c) => c.id);
    expect(failed).toEqual(["secure", "signed", "record"]);
    // Signed, but by some other key: not the agent's commitment.
    const other = privateKeyToAccount(generatePrivateKey());
    const forged = await checkAgent(agent, {
      registryId: REGISTRY,
      fetchImpl: fakeAgent({}, true, { signer: other }) as never,
    });
    expect(forged.find((c) => c.id === "signed")).toMatchObject({ ok: false });
  });
});

async function setup() {
  const db: Db = await testDb();
  const market = { all: async () => [agent], agents: async () => [agent] } as unknown as Market;
  const lines: string[] = [];
  const topic = fakeTopic();
  const reviews = agentReviewService(db, {
    market,
    pub: topic.pub,
    registryId: REGISTRY,
    house: new Set(),
    allowLocalHttp: false,
    log: (l) => lines.push(l),
  });
  return { db, reviews, market, lines, topic };
}

describe("the market's gate", () => {
  it("shows an agent once it passes; one failed check is a blip, two in a row hide it", async () => {
    const { reviews, topic } = await setup();
    vi.stubGlobal("fetch", fakeAgent());
    expect((await reviews.review(agent, { operator: "person" })).status).toBe("approved");
    expect((await reviews.shown()).has(AGENT.toLowerCase())).toBe(true);
    vi.stubGlobal("fetch", fakeAgent({}, false));
    expect((await reviews.review(agent, { operator: "person" })).status).toBe("approved");
    const r = await reviews.review(agent, { operator: "person" });
    expect(r).toMatchObject({ status: "suspended", failures: 2 });
    expect((await reviews.shown()).has(AGENT.toLowerCase())).toBe(false);
    // Each change of status goes on the public topic (an unchanged one only daily).
    await topic.pub.settled();
    expect(topic.messages.map((m) => [m.type, m.status, m.operator])).toEqual([
      ["review", "approved", "person"],
      ["review", "suspended", "person"],
    ]);
    expect(topic.messages[1]?.failed).toEqual(["reachable"]);
  });

  it("a fresh listing is reviewed at once if it's one of ours, never a stranger's", async () => {
    const { db, reviews: stranger, market } = await setup();
    vi.stubGlobal("fetch", fakeAgent());
    await stranger.onListed(AGENT);
    expect(await stranger.get(AGENT)).toBeNull(); // nobody asked to list it
    const ours = agentReviewService(db, {
      market,
      registryId: REGISTRY,
      house: new Set([AGENT.toLowerCase()]),
      allowLocalHttp: false,
      log: () => {},
    });
    await ours.onListed(AGENT);
    expect(await ours.get(AGENT)).toMatchObject({ status: "approved", operator: "agentnet" });
  });

  it("no look-alikes: an approved agent's name stays its own", async () => {
    const { db, reviews } = await setup();
    vi.stubGlobal("fetch", fakeAgent());
    await reviews.review(agent, { operator: "person" });
    const copy = {
      ...agent,
      agent: privateKeyToAccount(generatePrivateKey()).address,
      name: "testy ",
    };
    const market = { all: async () => [agent, copy] } as unknown as Market;
    const r2 = agentReviewService(db, {
      market,
      registryId: REGISTRY,
      house: new Set(),
      allowLocalHttp: false,
      log: () => {},
    });
    const fake = fakeAgent({ payee: copy.agent });
    vi.stubGlobal("fetch", fake);
    const r = await r2.review(copy, { operator: "person" });
    expect(r.status).toBe("failed");
    expect(r.checks[0]).toMatchObject({ id: "name", ok: false });
  });

  it("listing: a real account (not a demo), and the agent's own signature for it", async () => {
    const { db, reviews, market } = await setup();
    vi.stubGlobal("fetch", fakeAgent());
    const app = marketRoutes(db, { market, reviews });
    const [user] = await db.insert(users).values({ isDemo: true }).returning();
    if (!user) throw new Error("no user");
    const cookie = `app_session=${await createSession(db, user.id)}`;
    const list = (signature: string) =>
      app.request("/market/list", {
        method: "POST",
        headers: { Cookie: cookie, "content-type": "application/json" },
        body: JSON.stringify({ agent: AGENT, signature }),
      });
    const good = await key.signMessage({ message: listMessage(AGENT, user.id) });
    expect((await list(good)).status).toBe(403); // a throwaway demo account
    await db.update(users).set({ isDemo: false });
    const someoneElse = await privateKeyToAccount(generatePrivateKey()).signMessage({
      message: listMessage(AGENT, user.id),
    });
    expect((await list(someoneElse)).status).toBe(403);
    const ok = await list(good);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      name: "Testy",
      review: { status: "approved", operator: "person" },
    });
    const page = await (await app.request(`/market/agents/${AGENT}`)).json();
    expect(page).toMatchObject({ endpointHost: "agent.example", review: { status: "approved" } });
  });
});
