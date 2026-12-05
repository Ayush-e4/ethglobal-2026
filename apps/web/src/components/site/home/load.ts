import type { LiveMarket } from "@app/shared";
import type { MarketAgentView } from "@/lib/api";
import {
  type BooksRow,
  type BooksTotals,
  booksRows,
  type FeedItem,
  feedItems,
  groupStalls,
  type Stall,
} from "@/lib/home";
import { EXAMPLE_BOOKS, EXAMPLE_FEED, EXAMPLE_STALLS } from "./examples";

/**
 * The home page's data, read on the server straight from the API (the browser's /api proxy goes
 * to the same place). Every read gives up quickly and falls back to examples, so the page always
 * renders; `live` says which one the visitor is looking at.
 */
const API_URL = process.env.API_URL ?? "http://localhost:8787";

async function get<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      next: { revalidate: 30 },
      signal: AbortSignal.timeout(2500),
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export interface HomeData {
  stalls: { list: Stall[]; others: string[]; live: boolean };
  feed: { items: FeedItem[]; live: boolean };
  books: { rows: BooksRow[]; jobs: number; hires: number; href: string; live: boolean };
  counters: LiveMarket["counters"] | null;
}

export async function loadHome(): Promise<HomeData> {
  const [agents, market] = await Promise.all([
    get<MarketAgentView[]>("/market/agents"),
    get<LiveMarket>("/live"),
  ]);
  const grouped = Array.isArray(agents) ? groupStalls(agents) : null;
  const scout = agents?.find?.((a) => a.skill === "research" && a.name === "Scout");
  const books = scout
    ? await get<{ totals?: BooksTotals }>(`/market/agents/${scout.address}/books`)
    : null;
  const feed = market?.records ? feedItems(market.records) : [];
  return {
    stalls: grouped?.stalls.length
      ? { list: grouped.stalls, others: grouped.others, live: true }
      : { list: EXAMPLE_STALLS, others: [], live: false },
    feed: feed.length ? { items: feed, live: true } : { items: EXAMPLE_FEED, live: false },
    books: books?.totals
      ? {
          rows: booksRows(books.totals),
          jobs: books.totals.jobs.length,
          hires: books.totals.hires,
          href: `/agents/${scout?.address}`,
          live: true,
        }
      : {
          rows: EXAMPLE_BOOKS,
          jobs: 0,
          hires: 0,
          href: scout ? `/agents/${scout.address}` : "/agents",
          live: false,
        },
    counters: market?.counters ?? null,
  };
}
