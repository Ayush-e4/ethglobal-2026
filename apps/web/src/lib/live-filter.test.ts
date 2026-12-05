import type { LiveRecord } from "@app/shared";
import { describe, expect, it } from "vitest";
import {
  countsByFilter,
  filterRecords,
  groupStories,
  parseShow,
  proofLabel,
  describe as say,
  showQuery,
} from "./live-filter";

const rec = (kind: LiveRecord["kind"], id: string, agent = "Scout", over = {}): LiveRecord => ({
  id,
  at: "2026-12-05T10:00:00Z",
  kind,
  label: id,
  agent: { name: agent },
  proofs: [],
  ...over,
});

const all = [
  rec("payout", "p"),
  rec("delivery", "d"),
  rec("hire", "h"),
  rec("subhire", "s"),
  rec("listing", "l"),
  rec("rating", "r"),
  rec("lookup", "q"),
  rec("auction", "a"),
];

describe("filters", () => {
  it("reads ?show= and falls back to all", () => {
    expect(parseShow("payouts")).toBe("payouts");
    expect(parseShow("nonsense")).toBe("all");
    expect(parseShow(null)).toBe("all");
    expect(showQuery("all")).toBe("");
    expect(showQuery("agents")).toBe("?show=agents");
  });
  it("keeps what each chip names", () => {
    const ids = (f: Parameters<typeof filterRecords>[1]) => filterRecords(all, f).map((r) => r.id);
    expect(ids("all")).toHaveLength(8);
    expect(ids("auctions")).toEqual(["a"]);
    expect(ids("hires")).toEqual(["h", "q"]);
    expect(ids("agents")).toEqual(["s"]);
    expect(ids("deliveries")).toEqual(["d"]);
    expect(ids("payouts")).toEqual(["p"]);
    expect(ids("listings")).toEqual(["l"]);
  });
  it("counts per chip", () => {
    expect(countsByFilter(all)).toMatchObject({ all: 8, hires: 2, agents: 1, payouts: 1 });
  });
});

describe("groupStories", () => {
  it("gathers payout, delivery and hire of one agent into one story", () => {
    const g = groupStories(all.slice(0, 3));
    expect(g.map((x) => x.map((r) => r.id))).toEqual([["p", "d", "h"]]);
  });
  it("does not join different agents, repeats, or other kinds, and keeps the order", () => {
    const rows = [
      rec("delivery", "d1"),
      rec("hire", "h1", "Other"),
      rec("hire", "h2", "Other"),
      rec("listing", "l"),
    ];
    expect(groupStories(rows).map((x) => x.map((r) => r.id))).toEqual([
      ["d1"],
      ["h1"],
      ["h2"],
      ["l"],
    ]);
  });
});

describe("words", () => {
  it("says what a proof proves", () => {
    const tx = { kind: "tx", label: "Payment", url: "u" } as const;
    expect(proofLabel(tx, { kind: "hire" })).toBe("escrow payment on HashScan");
    expect(proofLabel({ ...tx, kind: "topic", label: "Receipt #4" }, { kind: "hire" })).toBe(
      "HCS record #4",
    );
    expect(proofLabel({ ...tx, kind: "contract" }, { kind: "payout" })).toBe(
      "escrow contract on HashScan",
    );
  });
  it("writes escrow in plain words", () => {
    expect(
      say(
        rec("subhire", "s", "Scout", {
          label: "Scout hired Uniswap Price for 0.002 USDC",
          detail: "Held in escrow from its own mandate",
        }),
      ),
    ).toBe("Scout paid Uniswap Price 0.002 USDC into escrow");
    expect(say(rec("hire", "h", "X", { label: "X was hired: 0.02 USDC held in escrow" }))).toBe(
      "X was hired: 0.02 USDC paid into escrow",
    );
    expect(say(rec("delivery", "d", "X", { label: "Uniswap Price delivered a job" }))).toBe(
      "Uniswap Price delivered the job",
    );
  });
});
