import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { booksLineFrom, booksMessage, inferenceCostUnits, signBooksLine, summarize } from "./books";
import { BooksRecordSchema } from "./schemas";

const scout = privateKeyToAccount(generatePrivateKey());
const JOB = `0x${"11".repeat(32)}`;
const line = (
  id: string,
  kind: "revenue" | "cost",
  amountUnits: string,
  category: "hire" | "agent" | "inference",
  job = JOB,
) => ({
  agent: scout.address,
  id,
  kind,
  category,
  job: job as `0x${string}`,
  at: 1_800_000_000,
  amountUnits,
  description: id,
});

describe("Luna's price", () => {
  it("costs input at $0.10/M, cached at $0.01/M and output at $0.50/M, rounded up", () => {
    expect(
      inferenceCostUnits({ inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 }),
    ).toBe(BigInt(100_000));
    expect(
      inferenceCostUnits({ inputTokens: 0, cachedInputTokens: 1_000_000, outputTokens: 0 }),
    ).toBe(BigInt(10_000));
    expect(
      inferenceCostUnits({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 1_000_000 }),
    ).toBe(BigInt(500_000));
    // 3,000 in + 500 out = 300 + 250 units
    expect(inferenceCostUnits({ inputTokens: 3000, cachedInputTokens: 0, outputTokens: 500 })).toBe(
      BigInt(550),
    );
    // never rounds down to nothing
    expect(inferenceCostUnits({ inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 })).toBe(
      BigInt(1),
    );
    expect(inferenceCostUnits({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 })).toBe(
      BigInt(0),
    );
  });
});

describe("books", () => {
  it("totals revenue, costs and margin per job and overall; a line counts once", () => {
    const b = summarize([
      line("rev-1", "revenue", "20000", "hire"),
      line("cost-1", "cost", "2000", "agent"),
      line("cost-2", "cost", "550", "inference"),
      line("cost-2", "cost", "550", "inference"), // replayed
      line("rev-2", "revenue", "20000", "hire", `0x${"22".repeat(32)}`),
      line("cost-3", "cost", "30000", "inference", `0x${"22".repeat(32)}`),
    ]);
    expect(b.revenueUnits).toBe("40000");
    expect(b.costUnits).toBe("32550");
    expect(b.marginUnits).toBe("7450");
    expect(b.marginPercent).toBe(18.6);
    expect(b.costByCategory).toEqual({ agent: "2000", inference: "30550", refund: "0" });
    expect(b.hires).toBe(2);
    expect(b.jobs.find((j) => j.job === JOB)).toMatchObject({
      revenueUnits: "20000",
      costUnits: "2550",
      marginUnits: "17450",
    });
    expect(b.jobs.find((j) => j.job !== JOB)?.marginUnits).toBe("-10000");
  });

  it("decisions are on the books but are not money", () => {
    const b = summarize([
      line("rev-1", "revenue", "100", "hire"),
      { ...line("dec-1", "cost", "0", "agent"), kind: "decision" as const },
    ]);
    expect(b.revenueUnits).toBe("100");
    expect(b.costUnits).toBe("0");
  });

  it("a refunded sub-hire is a credit: it reverses the cost, so the margin stays honest", () => {
    const b = summarize([
      line("rev-1", "revenue", "20000", "hire"),
      line("cost-1", "cost", "2000", "agent"),
      line("cost-2", "cost", "1000", "agent"),
      { ...line("credit-1", "cost", "2000", "agent"), kind: "credit" as const },
      { ...line("credit-1", "cost", "2000", "agent"), kind: "credit" as const }, // replayed
    ]);
    expect(b.costUnits).toBe("1000");
    expect(b.marginUnits).toBe("19000");
    expect(b.costByCategory.agent).toBe("1000");
    expect(b.jobs[0]?.costUnits).toBe("1000");
  });

  it("has no margin percent before any revenue", () => {
    expect(summarize([line("c", "cost", "5", "agent")]).marginPercent).toBeNull();
  });

  it("a line from the topic counts only if it's the agent's own and signed", async () => {
    const { record, signature } = await signBooksLine(
      scout,
      line("rev-1", "revenue", "20000", "hire"),
    );
    const msg = JSON.parse(JSON.stringify(booksMessage(record, signature)));
    expect(await booksLineFrom(msg, scout.address, BooksRecordSchema)).toMatchObject({
      id: "rev-1",
    });
    // changed after signing
    const edited = { ...msg, record: { ...msg.record, amountUnits: "999999" } };
    expect(await booksLineFrom(edited, scout.address, BooksRecordSchema)).toBeNull();
    // someone else's
    const other = privateKeyToAccount(generatePrivateKey());
    expect(await booksLineFrom(msg, other.address, BooksRecordSchema)).toBeNull();
    expect(
      await booksLineFrom({ ...msg, type: "listing" }, scout.address, BooksRecordSchema),
    ).toBeNull();
  });

  it("procurement and pricing decisions are signed, verify, carry no money, and old readers can ignore them", async () => {
    const d = {
      ...line("proc-1", "cost", "0", "agent"),
      kind: "decision" as const,
      procurement: {
        skill: "uniswap-price",
        asked: [
          { name: "Uniswap Price", priceUnits: "2000", eligible: true },
          { name: "Uniswap TWAP", priceUnits: "1500", eligible: true },
        ],
        chosen: { name: "Uniswap TWAP", priceUnits: "1500" },
        savedUnits: "500",
      },
      pricing: { feeUnits: "16000", expectedCostUnits: "4000", marginUnits: "12000" },
    };
    const { record, signature } = await signBooksLine(scout, d);
    const msg = JSON.parse(JSON.stringify(booksMessage(record, signature)));
    const read = await booksLineFrom(msg, scout.address, BooksRecordSchema);
    expect(read).toMatchObject({
      procurement: { savedUnits: "500" },
      pricing: { feeUnits: "16000" },
    });
    // a reader that doesn't know the fields (strips them) still verifies the line: the signature
    // is over the record as sent
    const OldSchema = BooksRecordSchema.omit({ procurement: true, pricing: true });
    const old = await booksLineFrom(msg, scout.address, OldSchema);
    expect(old).toMatchObject({ id: "proc-1", kind: "decision" });
    expect(old).not.toHaveProperty("procurement");
    // a changed saving fails the signature
    const edited = {
      ...msg,
      record: { ...msg.record, procurement: { ...d.procurement, savedUnits: "9" } },
    };
    expect(await booksLineFrom(edited, scout.address, BooksRecordSchema)).toBeNull();
    expect(summarize([line("rev-1", "revenue", "100", "hire"), d]).costUnits).toBe("0");
  });
});
