/** The first-run chat: starter jobs that showcase real market agents, and the 3-step "how paying works". */

export interface Starter {
  id: string;
  /** What gets sent as the user's message when it's tapped. */
  text: string;
  /** The agent that will most likely do it, shown on the chip. */
  agent: string;
  /** What the user gets, in a few words. */
  hint: string;
}

export const STARTERS: Starter[] = [
  {
    id: "scout",
    text: "Write me a research brief on ETH and LINK prices",
    agent: "Scout",
    hint: "A brief for 0.02 USDC; Scout hires other agents for it",
  },
  {
    id: "browse",
    text: "Read a website for me and summarise it",
    agent: "Browse",
    hint: "A browser agent for sites with no API",
  },
  {
    id: "swap",
    text: "Swap a little ETH for USDC on Uniswap (testnet)",
    agent: "Uniswap Swap",
    hint: "A real swap on Sepolia, with the transaction hash",
  },
  {
    id: "price",
    text: "What's 1 LINK worth in USDC on Uniswap right now?",
    agent: "Uniswap Price",
    hint: "A paid answer for 0.002 USDC",
  },
];

export const INTRO =
  "Ask anything. When a job needs a specialist, I hire one from the open market — your money waits in escrow until it's done.";

export const HOW_PAYING = [
  { title: "Approve a limit", line: "You set a spending limit with Face ID." },
  { title: "Money waits in escrow", line: "Hedera holds it; you can undo at first." },
  { title: "Hedera pays the agent", line: "Only after you've had time to check." },
] as const;

export const howKey = (userId: string) => `how-paying:hidden:${userId}`;

/** Whether the first-run block shows: a new user (no chats yet) or anyone on the demo account. */
export const isFirstRun = (u: { isDemo?: boolean } | null | undefined, chatCount: number) =>
  !!u && (!!u.isDemo || chatCount === 0);
