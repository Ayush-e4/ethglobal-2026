import { formatUsdc } from "@app/shared";
import { z } from "zod";
import { auctionView, bidView, limitUnits, runAuction } from "./auction";
import type { ToolContext, ToolDef, ToolDeps, ToolOutcome } from "./tool-types";

const GetQuotes = z.object({
  skill: z.string().regex(/^[a-z0-9_.-]{1,64}$/),
  input: z.record(z.string(), z.unknown()),
  maxPriceUsd: z.number().min(0).max(1_000_000).optional(),
});

/** Bids shown at once: the best of them, then the rest are only counted. */
const SHOWN = 6;

/** The test USDC for a number of units, for the assistant and for plain sentences. */
const test = (units: bigint | string) => `${formatUsdc(BigInt(units))} test USDC`;

const rated = (r?: { average: number; count: number }) =>
  r
    ? `${r.average.toFixed(1)}/5 from ${r.count} paid ${r.count === 1 ? "hire" : "hires"}`
    : "no ratings yet";

export const GET_QUOTES: ToolDef = {
  name: "get_quotes",
  description:
    "Asks every agent with this skill for a firm, signed offer (free): a request for quotes. The agents bid and Shikigami ranks the bids by total price, the agent's record on Hedera (jobs delivered, problems reported, ratings), promised delivery time and trust checks (ENS name, sealing key). Returns the bids best first, each with a one-line reason, plus how many agents were asked and bid, and who was left out and why. `input` is the form from agent_input, filled in. `maxPriceUsd` (optional) is the person's own limit in test USDC: bids above it are left out. Each offer's price is locked for about 10 minutes.",
  input_schema: {
    type: "object",
    properties: {
      skill: { type: "string" },
      input: { type: "object", description: "The form's fields, filled in" },
      maxPriceUsd: {
        type: "number",
        description:
          "Only if the person gave a limit: the most they will pay in test USDC (fee plus any price)",
      },
    },
    required: ["skill", "input"],
  },
};

/** A request for quotes run as an auction: the bids ranked, with reasons, on a card. */
export async function getQuotes(
  deps: ToolDeps,
  ctx: ToolContext,
  input: unknown,
): Promise<ToolOutcome> {
  const p = GetQuotes.safeParse(input);
  if (!p.success)
    return {
      result: "invalid input: give the skill and the form's fields as `input`",
      isError: true,
    };
  const { offers, problems, asked, declined } = await deps.market.quotes(
    p.data.skill,
    p.data.input,
  );
  if (offers.length === 0)
    return {
      result: problems.length
        ? `No offers. ${problems.join(" ")} Fix the input (agent_input shows the form) or ask the user.`
        : "No offers from the market's agents for that.",
    };
  const maxUnits = limitUnits(p.data.maxPriceUsd);
  const badges = (await deps.ens?.badges(offers.map((o) => o.agent))) ?? new Map();
  const auction = runAuction(offers, {
    badges,
    asked: asked ?? new Set(offers.map((o) => o.agent.agent)).size,
    declined: declined ?? [],
    maxUnits,
  });
  const { winner } = auction;
  if (!winner) {
    const over = auction.all.filter((r) => r.bid.left === "above your price limit");
    const cheapest = over.reduce(
      (m, r) => (r.bid.totalUnits < m ? r.bid.totalUnits : m),
      over[0]?.bid.totalUnits ?? 0n,
    );
    return {
      result:
        maxUnits !== undefined && over.length > 0
          ? `No bids within ${test(maxUnits)}. The cheapest bid was ${test(cheapest)}. Ask the person whether to raise the limit.`
          : `${auction.agentsBid} bids came in, but none can be hired: ${auction.left.map((l) => `${l.agent} (${l.why})`).join("; ")}.`,
    };
  }
  const shown = auction.standing.slice(0, SHOWN);
  await deps.saveQuotes(
    ctx.chatId,
    shown.map((r) => r.offer),
  ); // only bids shown here can be hired from this chat
  await deps
    .recordAuction?.({
      kind: "quote",
      skill: p.data.skill,
      asked: auction.asked,
      bids: offers.length,
      winner: {
        address: winner.offer.agent.agent,
        name: winner.offer.agent.name,
        totalUnits: winner.bid.totalUnits,
      },
      commitment: auction.commitment,
    })
    .catch(() => {}); // making it public never holds the person up
  const ens = (r: (typeof shown)[number]) => badges.get(r.offer.agent.agent.toLowerCase());
  return {
    result: JSON.stringify({
      auction: {
        agentsAsked: auction.asked,
        agentsBid: auction.agentsBid,
        bidsRanked: auction.standing.length,
        shown: shown.length,
        priceLimit: maxUnits !== undefined ? test(maxUnits) : undefined,
        leftOut: auction.left.map((l) => `${l.agent}: ${l.why}`),
        pick: { quote: winner.offer.key, agent: winner.offer.agent.name, why: winner.bid.reason },
        ranking:
          "price 40, record 30, delivery time 10, trust 20 (docs/market-bids.md). Say why the pick won in one short sentence.",
      },
      bids: shown.map((r) => ({
        rank: r.bid.rank,
        quote: r.offer.key,
        agent: r.offer.agent.name,
        reason: r.bid.reason,
        score: r.bid.score,
        title: r.offer.title,
        subtitle: r.offer.subtitle,
        why: r.offer.tag,
        details: r.offer.details?.slice(0, 3), // e.g. a return flight's way back
        price: r.offer.price
          ? `${r.offer.price.currency} ${Math.round(r.offer.price.amount)}`
          : undefined,
        // Paid with the fee into the same escrow (testnet scale), so undo and reports cover it.
        priceInEscrow: r.offer.priceUnits ? test(r.offer.priceUnits) : undefined,
        fee: test(r.offer.feeUnits),
        total: test(r.bid.totalUnits),
        deliveryMinutes: r.offer.etaMinutes,
        refundable: r.offer.refundable,
        rating: r.offer.rating,
        location: r.offer.location,
        agentModel: r.offer.agent.service?.model,
        agentPromise: r.offer.agent.service?.promise,
        jobsDelivered: r.offer.agent.delivered,
        reportedProblems: r.offer.agent.disputes ?? 0,
        agentRating: rated(r.offer.agent.rating),
        agentEns: ens(r)?.name,
        agentEnsVerified: ens(r)?.status === "verified",
        sealed: r.offer.sealed
          ? `asked sealed (${r.offer.sealed === "verified" ? "key confirmed by its ENS name" : "key from its listing, not confirmed by ENS"})`
          : undefined,
      })),
    }),
    card: {
      type: "quotes",
      skill: p.data.skill,
      reason: `${winner.offer.agent.name}: ${winner.bid.reason}`,
      auction: auctionView(auction, maxUnits),
      quotes: shown.map((r) => {
        const o = r.offer;
        const b = ens(r);
        return {
          key: o.key,
          title: `${o.title} · ${o.agent.name}`,
          note: o.subtitle ?? "",
          feeUnits: o.feeUnits,
          itemTotal: o.price ? Math.round(o.price.amount) : undefined,
          priceUnits: o.priceUnits,
          itemCurrency: o.price?.currency,
          reply: `Hire ${o.agent.name}: ${o.title} (quote ${o.key.slice(0, 10)})`,
          tag: o.tag,
          images: o.images,
          rating: o.rating,
          location: o.location,
          details: o.details,
          refundable: o.refundable,
          model: o.agent.service?.model,
          promise: o.agent.service?.promise,
          agentRating: o.agent.rating,
          ...(o.sealed ? { sealed: o.sealed } : {}),
          ...(b ? { agentEns: b.name, agentEnsStatus: b.status } : {}),
          bid: bidView(r),
        };
      }),
    },
  };
}
