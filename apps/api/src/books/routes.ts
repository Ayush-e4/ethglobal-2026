import { type Books, summarize } from "@app/records";
import { Hono } from "hono";
import { isAddress } from "viem";
import { type PublicReadOptions, publicRead } from "../net/public-read";
import { buying } from "./buying";
import type { BooksLine, BooksReader } from "./reader";
import { subHires } from "./subhires";

export interface BooksConfig {
  reader: BooksReader;
  hashscanUrl: string; // e.g. https://hashscan.io/testnet
  /** Hedera accounts that are the builder's own (operator, demo wallet…): revenue from them isn't outside revenue. */
  builderAccounts: Set<string>;
}

/** HashScan opens a transaction by its Hedera id (0.0.x@s.n), an EVM hash, or its consensus timestamp. */
const tx = (base: string, id: string) => `${base}/transaction/${id}`;

export function booksView(
  agent: string,
  read: { lines: BooksLine[]; messages: number; rejected: number },
  c: BooksConfig,
) {
  const records = read.lines.map((l) => l.record);
  const totals: Books = summarize(records);
  const money = read.lines.filter((l) => l.record.kind !== "decision");
  // Revenue by who paid: the books show who, and which payers are the builder's own.
  const payers = new Map<
    string,
    { account: string | null; address: string | null; units: bigint; hires: number }
  >();
  for (const l of read.lines) {
    if (l.record.kind !== "revenue") continue;
    const cp = l.record.counterparty;
    const key = (cp?.account ?? cp?.address ?? "unknown").toLowerCase();
    const p = payers.get(key) ?? {
      account: cp?.account ?? null,
      address: cp?.address ?? null,
      units: BigInt(0),
      hires: 0,
    };
    p.units += BigInt(l.record.amountUnits);
    p.hires++;
    payers.set(key, p);
  }
  const revenueByPayer = [...payers.values()].map((p) => ({
    account: p.account,
    address: p.address,
    units: p.units.toString(),
    hires: p.hires,
    builder: p.account ? c.builderAccounts.has(p.account) : false,
  }));
  const outside = revenueByPayer
    .filter((p) => !p.builder)
    .reduce((n, p) => n + BigInt(p.units), BigInt(0));
  // The reconciliation: the headline totals must equal the sum over every line and every job.
  // Credits (a refunded sub-hire) take away from costs.
  const sum = (kind: "revenue" | "cost") =>
    money
      .filter((l) => l.record.kind === kind || (kind === "cost" && l.record.kind === "credit"))
      .reduce(
        (n, l) => n + BigInt(l.record.kind === "credit" ? -1 : 1) * BigInt(l.record.amountUnits),
        BigInt(0),
      );
  const byJob = totals.jobs.reduce(
    (n, j) => ({ rev: n.rev + BigInt(j.revenueUnits), cost: n.cost + BigInt(j.costUnits) }),
    { rev: BigInt(0), cost: BigInt(0) },
  );
  return {
    agent,
    topic: { id: c.reader.topicId, hashscan: `${c.hashscanUrl}/topic/${c.reader.topicId}` },
    totals: { ...totals, outsideRevenueUnits: outside.toString() },
    revenueByPayer,
    subHires: subHires(read.lines, c.hashscanUrl),
    buying: buying(read.lines, totals.jobs, (l) => tx(c.hashscanUrl, l.timestamp)),
    reconciliation: {
      lines: read.lines.length,
      moneyLines: money.length,
      decisions: read.lines.length - money.length,
      revenueFromLines: sum("revenue").toString(),
      costFromLines: sum("cost").toString(),
      topicMessages: read.messages,
      rejectedMessages: read.rejected, // on the topic but not a valid signed line of this agent
      ok:
        sum("revenue").toString() === totals.revenueUnits &&
        sum("cost").toString() === totals.costUnits &&
        byJob.rev.toString() === totals.revenueUnits &&
        byJob.cost.toString() === totals.costUnits,
    },
    lines: [...read.lines].reverse().map((l) => ({
      id: l.record.id,
      kind: l.record.kind,
      category: l.record.category,
      job: l.record.job ?? null,
      escrow: l.record.escrow ?? null,
      at: l.record.at,
      amountUnits: l.record.amountUnits,
      description: l.record.description,
      counterparty: l.record.counterparty ?? null,
      inference: l.record.inference ?? null,
      procurement: l.record.procurement ?? null,
      pricing: l.record.pricing ?? null,
      payment: l.record.tx ? { tx: l.record.tx, hashscan: tx(c.hashscanUrl, l.record.tx) } : null,
      hcs: {
        seq: l.seq,
        timestamp: l.timestamp,
        hashscan: tx(c.hashscanUrl, l.timestamp),
      },
    })),
  };
}

/** GET /market/agents/:address/books: an agent's revenue and cost ledger, read from its HCS topic. */
export function booksRoutes(c: BooksConfig, limits?: PublicReadOptions) {
  const app = new Hono();
  // Reading a topic is many mirror-node pages: a small limit per visitor and a short cache.
  app.use("/market/agents/:address/books", publicRead(limits));
  app.get("/market/agents/:address/books", async (ctx) => {
    const address = ctx.req.param("address");
    if (!isAddress(address)) return ctx.json({ error: "not_found" }, 404);
    const read = await c.reader.read(address).catch(() => "down" as const);
    if (read === "down")
      return ctx.json(
        { error: "unavailable", message: "Couldn't read the books from Hedera just now." },
        502,
      );
    if (!read)
      return ctx.json({ error: "no_books", message: "This agent keeps no public books." }, 404);
    return ctx.json(booksView(address, read, c));
  });
  return app;
}
