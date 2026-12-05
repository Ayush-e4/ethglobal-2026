import { NETWORKS } from "@app/hedera";
import type { LiveMarket, LiveRecord } from "@app/shared";
import { formatUsdc } from "@app/shared";
import { count, desc, eq, inArray, isNotNull, like, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import type { MarketAuction } from "../db/schema";
import {
  agentReviews,
  hires,
  marketAgents,
  marketAuctions,
  marketDeliveries,
  marketDisputes,
  marketListings,
  marketRatings,
  marketReceipts,
  quotes,
} from "../db/schema";
import { contractProof, type Net, TESTNET, topicProofs, txProofs } from "./links";
import { SUBHIRE_PREFIX } from "./subhires";

/** Another source of public records (an agent's books on the topic, say), merged into the ticker. */
export type RecordSource = (db: Db, net: Net) => Promise<LiveRecord[]>;

const LIMIT = 40;
const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);

/** Each agent's name by address, for the records that only carry the address. */
async function names(db: Db, addresses: string[]) {
  const found = new Map<string, string>();
  if (!addresses.length) return found;
  const rows = await db
    .select({ address: marketAgents.address, name: marketAgents.name })
    .from(marketAgents)
    .where(inArray(marketAgents.address, [...new Set(addresses)]));
  for (const r of rows) found.set(r.address, r.name);
  return found;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One auction in plain words: "3 agents bid for a research job; Quill won at 0.015 test USDC". */
export function auctionRecord(a: MarketAuction, net: Net): LiveRecord {
  const price = `${formatUsdc(a.winningUnits)} test USDC`;
  const label =
    a.kind === "lookup"
      ? `${plural(a.bids, "agent", "agents")} could answer a ${a.skill} question; ${a.winnerName} was chosen at ${price}`
      : `${plural(a.bids, "agent", "agents")} bid for a ${a.skill} job; ${a.winnerName} won at ${price}`;
  return {
    id: `auction:${a.id}`,
    at: a.createdAt.toISOString(),
    kind: "auction",
    label,
    detail: `${plural(a.asked, "agent was", "agents were")} asked. Commitment to the bids: ${a.commitment.slice(0, 18)}…`,
    amountUnits: a.winningUnits.toString(),
    agent: { name: a.winnerName, address: a.winner },
    proofs: topicProofs(net, a.hcsSeq, a.hcsTx, "Auction record"),
  };
}

/** The newest public records: listings, hires paid into escrow, deliveries, payouts, ratings. */
export async function recentRecords(
  db: Db,
  net: Net,
  extra: RecordSource[] = [],
  registry?: string,
): Promise<LiveRecord[]> {
  const [listings, receipts, deliveries, ratings, paid, auctions] = await Promise.all([
    db
      .select({
        id: marketListings.id,
        at: marketListings.createdAt,
        seq: marketListings.hcsSeq,
        tx: marketListings.hcsTx,
        payload: marketListings.payload,
      })
      .from(marketListings)
      .where(isNotNull(marketListings.hcsSeq))
      .orderBy(desc(marketListings.createdAt))
      .limit(LIMIT),
    db
      .select({ r: marketReceipts, agent: hires.agentName })
      .from(marketReceipts)
      .leftJoin(hires, eq(hires.escrowId, marketReceipts.job))
      .orderBy(desc(marketReceipts.createdAt))
      .limit(LIMIT),
    db
      .select()
      .from(marketDeliveries)
      .where(isNotNull(marketDeliveries.hcsSeq))
      .orderBy(desc(marketDeliveries.createdAt))
      .limit(LIMIT),
    db
      .select()
      .from(marketRatings)
      .where(isNotNull(marketRatings.hcsSeq))
      .orderBy(desc(marketRatings.updatedAt))
      .limit(LIMIT),
    db
      .select({ h: hires, address: quotes.agentAddress })
      .from(hires)
      .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
      .where(eq(hires.status, "released"))
      .orderBy(desc(hires.updatedAt))
      .limit(LIMIT),
    db.select().from(marketAuctions).orderBy(desc(marketAuctions.createdAt)).limit(LIMIT),
  ]);
  const known = await names(db, [
    ...deliveries.map((d) => d.agent),
    ...ratings.map((r) => r.agent),
  ]);
  const out: LiveRecord[] = [];
  for (const l of listings) {
    const p = l.payload as { name?: string; skill?: string; title?: string };
    out.push({
      id: `listing:${l.id}`,
      at: l.at.toISOString(),
      kind: "listing",
      label: `${p.name ?? "An agent"} listed itself on the market`,
      detail: p.title ?? p.skill,
      agent: { name: p.name ?? "An agent" },
      proofs: topicProofs(net, l.seq, l.tx, "Signed listing"),
    });
  }
  for (const { r, agent } of receipts) {
    const usdc = `${formatUsdc(r.amountUnits)} USDC`;
    const sub = r.task.startsWith(SUBHIRE_PREFIX);
    const hire = r.kind === "hire";
    out.push({
      id: `receipt:${r.id}`,
      at: r.createdAt.toISOString(),
      kind: sub ? "subhire" : hire ? "hire" : "lookup",
      label: sub
        ? `An agent hired another agent: ${usdc} into escrow`
        : hire
          ? `${agent ?? "An agent"} was hired: ${usdc} held in escrow`
          : r.kind === "shop"
            ? `A shop was paid ${usdc}`
            : `A lookup was paid ${usdc} for an answer`,
      amountUnits: r.amountUnits.toString(),
      ...(agent ? { agent: { name: agent } } : {}),
      proofs: [
        ...txProofs(net, r.hederaTx, "Payment"),
        ...topicProofs(net, r.hcsSeq, r.hcsTx, "Receipt"),
      ],
    });
  }
  for (const d of deliveries) {
    const name = known.get(d.agent) ?? "An agent";
    out.push({
      id: `delivery:${d.escrowId}:${d.status}`,
      at: d.createdAt.toISOString(),
      kind: "delivery",
      label: d.status === "delivered" ? `${name} delivered a job` : `${name} refunded a job`,
      detail: "Signed by the agent's own key",
      agent: { name, address: d.agent },
      proofs: topicProofs(net, d.hcsSeq, d.hcsTx, "Signed delivery"),
    });
  }
  for (const r of ratings) {
    const name = known.get(r.agent) ?? "An agent";
    out.push({
      id: `rating:${r.hireId}`,
      at: r.updatedAt.toISOString(),
      kind: "rating",
      label: `${name} was rated ${stars(r.score)} by the buyer who paid`,
      agent: { name, address: r.agent },
      proofs: [
        ...topicProofs(net, r.hcsSeq, r.hcsTx, "Rating"),
        ...(r.erc8004Tx ? txProofs(net, r.erc8004Tx, "ERC-8004 reputation") : []),
      ],
    });
  }
  for (const { h, address } of paid) {
    const total = h.feeUnits + (h.priceUnits ?? 0n);
    out.push({
      id: `payout:${h.id}`,
      at: (h.reviewUntil ?? h.updatedAt).toISOString(),
      kind: "payout",
      label: `Hedera paid ${h.agentName} ${formatUsdc(total)} USDC by itself after the review window`,
      detail: "Scheduled by the escrow contract (HIP-1215): no server involved",
      amountUnits: total.toString(),
      agent: { name: h.agentName, address },
      proofs: registry ? [contractProof(net, registry, "The escrow contract")] : [],
    });
  }
  for (const a of auctions) out.push(auctionRecord(a, net));
  const more = (
    await Promise.all(extra.map((s) => s(db, net).catch(() => [] as LiveRecord[])))
  ).flat();
  return [...out, ...more].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, LIMIT);
}

/** Hires whose USDC sits in escrow right now: paid in, not yet released or refunded. */
const IN_ESCROW = ["held", "delivered", "disputed"] as const;

/**
 * The headline numbers: agents, jobs, USDC moved and held in escrow, sub-hires, payouts Hedera
 * made itself, records on Hedera. `books` is how many agent-to-agent payments the agents' own
 * signed books add (they are read from Hedera, not the database).
 */
export async function counters(db: Db, books = 0): Promise<LiveMarket["counters"]> {
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const [
    agents,
    jobs,
    moved,
    held,
    subs,
    payouts,
    listings,
    receipts,
    deliveries,
    ratings,
    ds,
    rv,
    au,
  ] = await Promise.all([
    n(db.select({ n: count() }).from(agentReviews).where(eq(agentReviews.status, "approved"))),
    n(
      db
        .select({ n: count() })
        .from(hires)
        .where(inArray(hires.status, ["held", "delivered", "released", "disputed", "refunded"])),
    ),
    db
      .select({ v: sql<string>`coalesce(sum(${marketReceipts.amountUnits}), 0)::text` })
      .from(marketReceipts),
    db
      .select({
        v: sql<string>`coalesce(sum(${hires.feeUnits} + coalesce(${hires.priceUnits}, 0)), 0)::text`,
      })
      .from(hires)
      .where(inArray(hires.status, [...IN_ESCROW])),
    n(
      db
        .select({ n: count() })
        .from(marketReceipts)
        .where(like(marketReceipts.task, `${SUBHIRE_PREFIX}%`)),
    ),
    n(db.select({ n: count() }).from(hires).where(eq(hires.status, "released"))),
    n(db.select({ n: count() }).from(marketListings).where(isNotNull(marketListings.hcsSeq))),
    n(db.select({ n: count() }).from(marketReceipts).where(isNotNull(marketReceipts.hcsSeq))),
    n(db.select({ n: count() }).from(marketDeliveries).where(isNotNull(marketDeliveries.hcsSeq))),
    n(db.select({ n: count() }).from(marketRatings).where(isNotNull(marketRatings.hcsSeq))),
    n(db.select({ n: count() }).from(marketDisputes).where(isNotNull(marketDisputes.hcsSeq))),
    n(db.select({ n: count() }).from(agentReviews).where(isNotNull(agentReviews.hcsSeq))),
    n(db.select({ n: count() }).from(marketAuctions).where(isNotNull(marketAuctions.hcsSeq))),
  ]);
  return {
    agents,
    jobs,
    usdcUnits: moved[0]?.v ?? "0",
    escrowUnits: held[0]?.v ?? "0",
    subhires: subs + books,
    payouts,
    records: listings + receipts + deliveries + ratings + ds + rv + au,
  };
}

/** The topic itself, for "read it yourself". */
export function topicOf(net: Net) {
  if (!net.topicId) return null;
  const n = NETWORKS[net.network];
  return {
    id: net.topicId,
    hashscan: `${n.hashscanUrl}/topic/${net.topicId}`,
    mirror: `${n.mirrorUrl}/api/v1/topics/${net.topicId}/messages`,
  };
}

export async function liveMarket(
  db: Db,
  net: Net = TESTNET,
  extra: RecordSource[] = [],
  registry?: string,
): Promise<LiveMarket> {
  // The extra sources are read once: the records they add are also counted (agent-to-agent hires).
  const added = (
    await Promise.all(extra.map((s) => s(db, net).catch(() => [] as LiveRecord[])))
  ).flat();
  const books = added.filter((r) => r.kind === "subhire").length;
  const [c, records] = await Promise.all([
    counters(db, books),
    recentRecords(db, net, [async () => added], registry),
  ]);
  return { counters: c, topic: topicOf(net), records, now: new Date().toISOString() };
}
