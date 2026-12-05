import type { LiveProof, LiveRecord } from "@app/shared";

/** The chips above the market's records, and what each keeps. `?show=` in the URL holds the choice. */
export const FILTERS = [
  { id: "all", name: "All", kinds: null },
  { id: "hires", name: "Hires", kinds: ["hire", "lookup"] },
  { id: "auctions", name: "Auctions", kinds: ["auction"] },
  { id: "agents", name: "Agents hiring agents", kinds: ["subhire"] },
  { id: "deliveries", name: "Deliveries", kinds: ["delivery"] },
  { id: "payouts", name: "Payouts", kinds: ["payout"] },
  { id: "listings", name: "Listings", kinds: ["listing"] },
] as const satisfies readonly { id: string; name: string; kinds: LiveRecord["kind"][] | null }[];

export type FilterId = (typeof FILTERS)[number]["id"];

/** A `?show=` value to a filter; anything unknown is "all". */
export function parseShow(value: string | null | undefined): FilterId {
  return FILTERS.find((f) => f.id === value)?.id ?? "all";
}

export function matches(r: Pick<LiveRecord, "kind">, id: FilterId) {
  const kinds: readonly string[] | null = FILTERS.find((f) => f.id === id)?.kinds ?? null;
  return kinds === null || kinds.includes(r.kind);
}

export const filterRecords = (records: LiveRecord[], id: FilterId) =>
  id === "all" ? records : records.filter((r) => matches(r, id));

/** How many records each chip would show. */
export const countsByFilter = (records: LiveRecord[]) =>
  Object.fromEntries(FILTERS.map((f) => [f.id, filterRecords(records, f.id).length])) as Record<
    FilterId,
    number
  >;

/** The `?show=` query to write for a choice: nothing for "all". */
export const showQuery = (id: FilterId) => (id === "all" ? "" : `?show=${id}`);

/** The steps of one hire's escrow story, newest first on the page: paid out, delivered, paid in. */
const STEP: Partial<Record<LiveRecord["kind"], number>> = { payout: 0, delivery: 1, hire: 2 };

/**
 * Newest-first records, with a hire's adjacent steps gathered into one story (paid into escrow,
 * delivered, paid out) when they follow each other for the same agent. Pure presentation: it
 * never reorders, drops or invents a record, and a lone record is a group of one.
 */
export function groupStories(records: LiveRecord[]): LiveRecord[][] {
  const out: LiveRecord[][] = [];
  for (const r of records) {
    const group = out[out.length - 1];
    const last = group?.[group.length - 1];
    const step = STEP[r.kind];
    const prev = last ? STEP[last.kind] : undefined;
    if (
      group &&
      last &&
      step !== undefined &&
      prev !== undefined &&
      step > prev &&
      r.agent?.name &&
      r.agent.name === last.agent?.name
    )
      group.push(r);
    else out.push([r]);
  }
  return out;
}

/** What a proof link proves, in words ("escrow on HashScan"), from the kind of proof and record. */
export function proofLabel(p: LiveProof, r: Pick<LiveRecord, "kind">): string {
  const seq = /#(\d+)/.exec(p.label)?.[1];
  switch (p.kind) {
    case "tx":
      return r.kind === "hire" || r.kind === "subhire" || r.kind === "lookup"
        ? "escrow payment on HashScan"
        : "transaction on HashScan";
    case "topic":
      return seq ? `HCS record #${seq}` : "HCS record";
    case "mirror":
      return "raw message (mirror node)";
    case "contract":
      return "escrow contract on HashScan";
    case "schedule":
      return "payout schedule on HashScan";
    case "erc8004":
      return "ERC-8004 reputation";
    default:
      return p.label;
  }
}

/** The one plain line for a record: an escrowed sub-hire reads "X paid Y 0.002 USDC into escrow". */
export function describe(r: LiveRecord): string {
  if (r.kind === "subhire" && /escrow/i.test(r.detail ?? "")) {
    const m = /^(.+?) hired (.+?) for ([\d.,]+ USDC)$/.exec(r.label);
    if (m) return `${m[1]} paid ${m[2]} ${m[3]} into escrow`;
  }
  if (r.kind === "hire") {
    const m = /^(.+?) was hired: ([\d.,]+ USDC) held in escrow$/.exec(r.label);
    if (m) return `${m[1]} was hired: ${m[2]} paid into escrow`;
  }
  if (r.kind === "delivery") return r.label.replace(/ delivered a job$/, " delivered the job");
  return r.label;
}
