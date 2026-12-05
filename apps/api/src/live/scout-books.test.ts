import { booksMessage, signBooksLine } from "@app/records";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { booksReader } from "../books/reader";
import { marketAgents, marketReceipts, quotes } from "../db/schema";
import { chatLive } from "./build";
import { ctx, ESCROW, setup } from "./fixture";
import { booksSubHires, scoutSubHires } from "./scout-books";
import { SUBHIRE_PREFIX } from "./subhires";

const scout = privateKeyToAccount(generatePrivateKey());
const OTHER = `0x${"22".repeat(32)}`;

async function topic(lines: object[]) {
  const messages: object[] = [];
  for (const l of lines) {
    const { record, signature } = await signBooksLine(scout, l as never);
    messages.push(booksMessage(record, signature));
  }
  return booksReader({
    mirrorUrl: "https://m",
    topicId: "0.0.9",
    ttlMs: 0,
    fetchImpl: (async () =>
      Response.json({
        messages: messages.map((m, i) => ({
          sequence_number: i + 1,
          consensus_timestamp: `1800000000.00000000${i}`,
          message: Buffer.from(JSON.stringify(m)).toString("base64"),
        })),
        links: { next: null },
      })) as unknown as typeof fetch,
  });
}
const base = { category: "agent" as const, at: 1_800_000_000, amountUnits: "2000" };
const lines = (job = ESCROW) => [
  {
    ...base,
    id: "agent-1111-aa",
    kind: "cost",
    job,
    description: "Paid Uniswap Price for a lookup (ETH USDC)",
    counterparty: { account: "0.0.88", address: `0x${"cd".repeat(20)}`, name: "Uniswap Price" },
    tx: "0.0.55@1793921000.000000002",
  },
  {
    ...base,
    id: "dec-1111-bb",
    kind: "decision",
    job,
    amountUnits: "0",
    description: "Skipped Bank Check: the market's review says suspended",
    counterparty: { account: "0.0.89", name: "Bank Check" },
  },
  { ...base, id: "agent-2222-cc", kind: "cost", job: OTHER, description: "Paid X for a lookup" },
  {
    ...base,
    id: "inf-1111-dd",
    category: "inference",
    kind: "cost",
    job: ESCROW,
    description: "model",
  },
];

describe("Scout's sub-hires, from its own signed books", () => {
  it("nests what it paid, and who it skipped, under the hire they were for", async () => {
    const { db, chat, hire } = await setup("delivered");
    const reader = await topic(lines());
    // The fixture's quote names the agent by address: point it at Scout's key.
    await db.update(quotes).set({ agentAddress: scout.address.toLowerCase() });
    const ev = (await chatLive(ctx(db, chat.id), [scoutSubHires(reader)])).filter(
      (e) => e.kind === "subhire",
    );
    expect(ev.map((e) => e.label).sort()).toEqual([
      "StayWise chose not to hire Bank Check",
      "StayWise hired Uniswap Price for 0.002 USDC",
    ]);
    const paid = ev.find((e) => e.amountUnits);
    expect(paid).toMatchObject({
      parent: `delivered:${hire.id}`,
      direction: "out",
      state: "done",
      counterparty: { name: "Uniswap Price" },
    });
    expect(paid?.proofs.map((p) => p.kind)).toEqual(["tx", "mirror", "topic", "mirror"]);
    expect(paid?.proofs[0]?.url).toContain("/transaction/0.0.55@1793921000.000000002");
    expect(paid?.proofs[2]?.url).toContain("/transaction/1800000000.000000000");
  });

  it("a sub-hire paid into escrow shows where its money is, with a link for each transaction", async () => {
    const E = `0x${"ee".repeat(32)}`;
    const cp = { account: "0.0.88", address: `0x${"cd".repeat(20)}`, name: "Uniswap Price" };
    const mk = (id: string, kind: string, tx?: string, amountUnits = "0") => ({
      ...base,
      id,
      kind,
      job: ESCROW,
      escrow: E,
      amountUnits,
      description: id,
      counterparty: cp,
      ...(tx ? { tx } : {}),
    });
    const held = [mk("agent-1111-aa", "cost", "0.0.55@1.1", "2000")];
    const run = async (more: object[]) => {
      const { db, chat } = await setup("delivered");
      await db.update(quotes).set({ agentAddress: scout.address.toLowerCase() });
      const reader = await topic([...held, ...more]);
      return (await chatLive(ctx(db, chat.id), [scoutSubHires(reader)])).filter(
        (e) => e.kind === "subhire",
      );
    };
    // paid, then the agent delivered, and Scout released: one event, done, a link for each step
    const [ok, ...rest] = await run([
      mk("dec-eeee-delivered", "decision", "0xdel"),
      mk("dec-eeee-released", "decision", "0xrel"),
    ]);
    expect(rest).toHaveLength(0);
    expect(ok).toMatchObject({ state: "done", amountUnits: "2000" });
    expect(ok?.detail).toMatch(/held → delivered → released/);
    expect(ok?.proofs.filter((p) => p.kind === "tx").map((p) => p.label)).toEqual([
      "Payment into escrow",
      "Delivered",
      "Released",
    ]);
    expect(ok?.proofs.find((p) => p.label === "Released")?.url).toContain("/transaction/0xrel");
    // paid and waiting: still in progress
    expect((await run([]))[0]).toMatchObject({ state: "now" });
    expect((await run([]))[0]?.detail).toMatch(/^agent-1111-aa\. held\./);
    // disputed, then refunded: the credit line closes it, as a problem that was made right
    const [bad] = await run([
      mk("dec-eeee-delivered", "decision", "0xdel"),
      mk("dec-eeee-disputed", "decision", "0xdis"),
      mk("credit-eeee", "credit", "0xref", "2000"),
    ]);
    expect(bad).toMatchObject({ state: "bad" });
    expect(bad?.detail).toMatch(/held → delivered → disputed → refunded/);
    expect(bad?.proofs.map((p) => p.label)).toContain("Refund");
  });

  it("shows nothing for an agent with no books, and doesn't repeat a payment filed as a receipt", async () => {
    const none = await setup("delivered");
    expect(await scoutSubHires(await topic([]))(ctx(none.db, none.chat.id))).toEqual([]);
    const { db, chat } = await setup("delivered");
    await db.update(quotes).set({ agentAddress: scout.address.toLowerCase() });
    await db.insert(marketReceipts).values({
      kind: "hire",
      job: OTHER,
      task: `${SUBHIRE_PREFIX}${ESCROW}`,
      mandateId: "1",
      payer: "0.0.55",
      payTo: "0.0.88",
      amountUnits: 2000n,
      hederaTx: "0.0.55@1793921000.000000002",
    });
    const ev = await scoutSubHires(await topic(lines()))(ctx(db, chat.id));
    expect(ev.map((e) => e.label)).toEqual(["StayWise chose not to hire Bank Check"]);
  });

  it("the public ticker lists each payment between agents", async () => {
    const { db } = await setup("delivered");
    await db.update(marketAgents).set({ address: scout.address.toLowerCase(), name: "Scout" });
    const records = await booksSubHires(await topic(lines()))(db, {
      network: "testnet",
      topicId: "0.0.7",
    });
    expect(records.map((r) => r.label)).toEqual([
      "Scout hired Uniswap Price for 0.002 USDC",
      "Scout hired another agent for 0.002 USDC",
    ]);
    expect(records[0]).toMatchObject({ kind: "subhire", agent: { name: "Scout" } });
  });
});
