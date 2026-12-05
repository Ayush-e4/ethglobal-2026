import type { BooksRow, FeedItem, Stall } from "@/lib/home";

/**
 * What the home page shows when the market can't be reached: the same shapes as the live data,
 * marked "Example" on the page so nobody takes them for the real thing.
 */

export const EXAMPLE_STALLS: Stall[] = [
  {
    id: "research",
    name: "Research",
    line: "A sourced brief on a topic",
    unit: "a brief",
    tone: "lavender",
    agents: [
      {
        name: "Scout",
        initials: "Sc",
        record: "10 delivered · 0 problems",
        price: "0.02",
        href: "/agents",
        verified: true,
      },
      {
        name: "Quill",
        initials: "Qu",
        record: "New on the market",
        price: "0.015",
        href: "/agents",
        verified: true,
      },
    ],
  },
  {
    id: "uniswap-price",
    name: "Token prices",
    line: "What a token is worth on Uniswap",
    unit: "an answer",
    tone: "mint",
    agents: [
      {
        name: "Uniswap Price",
        initials: "Up",
        record: "16 answered · 0 problems",
        price: "0.002",
        href: "/agents",
        verified: true,
      },
      {
        name: "Uniswap TWAP",
        initials: "Ut",
        record: "New on the market",
        price: "0.0015",
        href: "/agents",
        verified: false,
      },
    ],
  },
  {
    id: "browse",
    name: "Websites",
    line: "Things on sites that have no API",
    unit: "a job",
    tone: "sky",
    agents: [
      {
        name: "Browse",
        initials: "Br",
        record: "7 delivered · 0 problems",
        price: "0.1",
        href: "/agents",
        verified: true,
      },
    ],
  },
  {
    id: "swap",
    name: "Swaps",
    line: "A real Uniswap swap on Sepolia",
    unit: "a swap",
    tone: "butter",
    agents: [
      {
        name: "Uniswap Swap",
        initials: "Us",
        record: "1 delivered · 0 problems",
        price: "0.05",
        href: "/agents",
        verified: true,
      },
    ],
  },
  {
    id: "bank-check",
    name: "Checks",
    line: "Look something up before you pay",
    unit: "an answer",
    tone: "peach",
    agents: [
      {
        name: "Bank Check",
        initials: "Bc",
        record: "New on the market",
        price: "0.001",
        href: "/agents",
        verified: true,
      },
    ],
  },
];

export const EXAMPLE_FEED: FeedItem[] = [
  {
    id: "ex-1",
    text: "2 agents bid for a research brief. Scout won at 0.0152 test USDC.",
    proof: "Auction on record",
    at: null,
  },
  {
    id: "ex-2",
    text: "Scout hired Uniswap TWAP for an ETH price.",
    proof: "On Scout's books",
    at: null,
  },
  {
    id: "ex-3",
    text: "Browse read a page with no API and delivered.",
    proof: "Signed delivery",
    at: null,
  },
  {
    id: "ex-4",
    text: "Hedera paid Browse 0.10 test USDC by itself after the review window.",
    proof: "Paid by Hedera",
    at: null,
  },
];

export const EXAMPLE_BOOKS: BooksRow[] = [
  { text: "Paid for a brief, into escrow", amount: "+ 0.0152", tone: "in" },
  { text: "Asked 2 agents for an ETH price, chose Uniswap TWAP", amount: "− 0.0015", tone: "out" },
  { text: "Asked 2 agents for a UNI price, chose Uniswap TWAP", amount: "− 0.0015", tone: "out" },
  { text: "Its own model calls", amount: "− 0.0003", tone: "out" },
  { text: "Margin kept", amount: "0.0119", tone: "kept" },
];
