import { describe, expect, it } from "vitest";
import { TESTNET } from "../live/links";
import { recentRecords } from "../live/public";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { type AuctionOutcome, auctionRecords } from "./auctions";

const outcome = (over: Partial<AuctionOutcome> = {}): AuctionOutcome => ({
  kind: "quote",
  skill: "research",
  asked: 4,
  bids: 3,
  winner: {
    address: "0xAbC0000000000000000000000000000000000001",
    name: "Quill",
    totalUnits: 15000n,
  },
  commitment: `0x${"ab".repeat(32)}`,
  ...over,
});

describe("public auction records", () => {
  it("goes on the topic with counts, winner, price and a commitment: nothing else", async () => {
    const db = await testDb();
    const { pub, messages } = fakeTopic();
    await auctionRecords(db, pub).record(outcome());
    await pub.settled();
    expect(messages).toEqual([
      {
        v: 1,
        type: "auction",
        kind: "quote",
        skill: "research",
        asked: 4,
        bids: 3,
        winner: "0xabc0000000000000000000000000000000000001",
        winningUnits: "15000",
        commitment: `0x${"ab".repeat(32)}`,
      },
    ]);
  });

  it("shows on /live in plain words, with its proof on the topic", async () => {
    const db = await testDb();
    const { pub } = fakeTopic();
    const rec = auctionRecords(db, pub);
    await rec.record(outcome());
    await rec.record(
      outcome({
        kind: "lookup",
        skill: "uniswap-price",
        asked: 2,
        bids: 2,
        winner: {
          address: "0xabc0000000000000000000000000000000000002",
          name: "Uniswap Price",
          totalUnits: 1000n,
        },
      }),
    );
    await pub.settled();
    const rows = (await recentRecords(db, TESTNET)).filter((r) => r.kind === "auction");
    const labels = rows.map((r) => r.label).sort();
    expect(labels).toEqual([
      "2 agents could answer a uniswap-price question; Uniswap Price was chosen at 0.001 test USDC",
      "3 agents bid for a research job; Quill won at 0.015 test USDC",
    ]);
    const job = rows.find((r) => r.label.startsWith("3 agents"));
    expect(job?.detail).toContain("4 agents were asked");
    expect(job?.proofs.length).toBeGreaterThan(0);
  });

  it("keeps the record when Hedera is down, and holds no buyer or job", async () => {
    const db = await testDb();
    const { pub } = fakeTopic({ fails: true });
    await auctionRecords(db, pub).record(outcome());
    await pub.settled();
    const rows = (await recentRecords(db, TESTNET)).filter((r) => r.kind === "auction");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.proofs).toEqual([]);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      "agent",
      "amountUnits",
      "at",
      "detail",
      "id",
      "kind",
      "label",
      "proofs",
    ]);
  });
});
