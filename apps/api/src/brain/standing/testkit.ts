import type { Answer } from "@app/shared";
import type { MarketAgent } from "../../concierge/market";
import type { ToolDeps } from "../../concierge/tool-types";
import type { Turn } from "../deps";
import { setupBrain } from "../testkit";
import { callTool } from "../tools-run";
import { answerStanding } from "./answer";
import type { StandingDeps } from "./tick";

/** A Uniswap Price-like lookup agent: 0.002 USDC a lookup. */
export const UNI: MarketAgent = {
  name: "Uniswap Price",
  skill: "uniswap-price",
  description: "The live price of one token in another",
  agent: "0x00000000000000000000000000000000000000c1",
  endpoint: "http://uniswap-price",
  feeUnits: "2000",
  form: {
    type: "object",
    properties: {
      base: { type: "string", maxLength: 12 },
      quote: { type: "string", maxLength: 12 },
      amount: { type: "number", minimum: 0.000001, maximum: 1000000 },
    },
    required: ["base"],
  },
  delivered: 0,
  kind: "lookup",
};

/** What Uniswap Price answers for 1 ETH at `price` USDC. */
export const priced = (price: number): Answer => ({
  title: `1 ETH = ${price} USDC on Uniswap v3`,
  lines: [
    {
      label: "Price",
      value: `1 ETH = ${price.toLocaleString("en-US", { minimumFractionDigits: 2 })} USDC`,
    },
    { label: "Route", value: "ETH → 0.05% → USDC" },
  ],
  source: "Uniswap v3 QuoterV2, Ethereum mainnet",
});

export const ETH_BELOW = {
  title: "ETH below 3,000 USDC",
  skill: "uniswap-price",
  input: [
    { name: "base", value: "ETH" },
    { name: "quote", value: "USDC" },
  ],
  every_minutes: 10,
  daily_at: null,
  condition: "below",
  field: "Price",
  threshold: 3000,
  max_runs: 10,
  budget_usdc: 0.02,
  ends_at: null,
};

type Ask = NonNullable<ToolDeps["ask"]>;

/**
 * A brain whose market has one lookup agent. Its `ask` answers with the next price in `prices`
 * (the last one repeats), or throws `fail` while it is set; every paid ask is counted.
 */
export async function setupStanding(o: { prices?: number[]; now?: Date } = {}) {
  const prices = [...(o.prices ?? [3100])];
  const asked: { chatId: string; input: Record<string, unknown> }[] = [];
  let fail: Error | null = null;
  const ask: Ask = async (_user, chatId, _agent, input) => {
    if (fail) throw fail;
    asked.push({ chatId, input });
    const price = prices[Math.min(asked.length - 1, prices.length - 1)] ?? 0;
    return { answer: priced(price), payTx: `0.0.5@1700000000.${asked.length}`, feeUnits: 2000n };
  };
  const market = { agents: async (skill: string) => (skill === UNI.skill ? [UNI] : []) };
  const t = await setupBrain([], { market: { market: market as never, ask }, now: o.now });
  const kit = t.brain.standing;
  const turn = (readWeb = false): Turn => ({
    user: t.user,
    chatId: t.chat.id,
    emit: (e) => t.events.push(e),
    memoryOn: true,
    untrusted: readWeb,
    readWeb,
    runIds: [],
  });
  const create = (over: Record<string, unknown> = {}, readWeb = false) =>
    callTool(
      t.brain.deps,
      turn(readWeb),
      "create_standing_order",
      JSON.stringify({ ...ETH_BELOW, ...over }),
    );
  /** Creates one and returns its id (throws if it was refused). */
  const proposed = async (over: Record<string, unknown> = {}) => {
    const out = await create(over);
    if (out.card?.type !== "standing_order") throw new Error(out.result);
    return out.card.id;
  };
  /** Start (or Not now) on the card, as the chat route passes it to the assistant. */
  const answer = (id: string, start = true, deps: StandingDeps = kit.deps) =>
    answerStanding(deps, kit.store, {
      context: { user: t.user, chatId: t.chat.id },
      text: "",
      standingOrder: { id, start },
      emit: (e) => t.events.push(e),
    });
  return {
    ...t,
    kit,
    asked,
    create,
    proposed,
    answer,
    turn,
    failWith: (e: Error | null) => {
      fail = e;
    },
  };
}
