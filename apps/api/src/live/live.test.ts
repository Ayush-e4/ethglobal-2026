import { describe, expect, it } from "vitest";
import {
  agentRuns,
  lookups,
  marketDeliveries,
  marketRatings,
  marketReceipts,
  runEvents,
} from "../db/schema";
import { chatLive } from "./build";
import { AGENT, CHILD, ctx, ESCROW, setup } from "./fixture";
import { SUBHIRE_PREFIX } from "./subhires";

describe("a chat's live events", () => {
  it("tells a hire in its undo window, with what's still to come", async () => {
    const { db, chat, hire } = await setup("held");
    const ev = await chatLive(ctx(db, chat.id));
    const by = (id: string) => ev.find((e) => e.id === id);
    expect(by(`hire:${hire.id}`)).toMatchObject({ actor: { kind: "user" }, amountUnits: "20000" });
    const escrow = by(`escrow:${hire.id}`);
    expect(escrow?.label).toContain("0.02 USDC held in escrow");
    expect(escrow?.proofs.map((p) => p.url)).toContain(
      "https://hashscan.io/testnet/transaction/0.0.5@1793920154.081520830",
    );
    expect(
      escrow?.proofs.some((p) => p.url.includes("/api/v1/transactions/0.0.5-1793920154-081520830")),
    ).toBe(true);
    expect(by(`undo:${hire.id}`)).toMatchObject({ state: "now", kind: "undo_window" });
    expect(by(`delivered:${hire.id}`)?.state).toBe("next");
    expect(by(`payout_paid:${hire.id}`)?.state).toBe("next");
  });

  it("shows the assistant's work, the quotes and the question, in order", async () => {
    const { db, chat } = await setup("held");
    const ev = await chatLive(ctx(db, chat.id));
    expect(ev.find((e) => e.kind === "asked")?.detail).toBe("Find me a hotel in Goa");
    const tools = ev.filter((e) => e.kind === "tool").map((e) => e.label);
    expect(tools).toEqual(["Searched the web", "Asked agents for live, signed quotes"]); // not `hire`
    const quote = ev.find((e) => e.kind === "quote");
    expect(quote).toMatchObject({
      actor: { name: "StayWise", erc8004Id: "42" },
      amountUnits: "20000",
    });
    expect(quote?.detail).toContain("Signed");
  });

  it("follows a delivery to the payout, with its public record", async () => {
    const { db, chat, hire } = await setup("delivered");
    await db.insert(marketDeliveries).values({
      escrowId: ESCROW,
      status: "delivered",
      agent: AGENT,
      task: "t",
      quoteKey: "0xq1",
      signature: "0xsig",
      hcsSeq: 7,
      hcsTx: "0.0.9@1700000000.7",
    });
    const ev = await chatLive(ctx(db, chat.id));
    const delivered = ev.find((e) => e.id === `delivered:${hire.id}`);
    expect(delivered).toMatchObject({ state: "done", detail: "Booking reference BK-1" });
    expect(delivered?.proofs[0]).toMatchObject({ kind: "topic", label: "Signed delivery #7" });
    expect(ev.find((e) => e.id === `review:${hire.id}`)?.state).toBe("now");
    expect(ev.find((e) => e.id === `payout_scheduled:${hire.id}`)?.proofs[0]?.url).toContain(
      "/contract/0xregistry",
    );
  });

  it("pays out, takes a rating, and shows a refund on an undone hire", async () => {
    const { db, chat, hire, user } = await setup("released");
    await db.insert(marketRatings).values({
      hireId: hire.id,
      userId: user.id,
      agent: AGENT,
      escrowId: ESCROW,
      score: 5,
      hcsSeq: 9,
      hcsTx: "0.0.9@1700000000.9",
      erc8004Tx: "0xfeed",
    });
    const ev = await chatLive(ctx(db, chat.id));
    expect(ev.find((e) => e.kind === "payout_paid")).toMatchObject({
      state: "done",
      label: "Hedera paid StayWise 0.02 USDC",
    });
    const rating = ev.find((e) => e.kind === "rating");
    expect(rating?.label).toContain("★★★★★");
    expect(rating?.proofs.map((p) => p.label)).toContain("ERC-8004 feedback");
    const undone = await setup("cancelled");
    const ev2 = await chatLive(ctx(undone.db, undone.chat.id));
    expect(ev2.find((e) => e.kind === "undone")).toMatchObject({ direction: "in" });
    expect(ev2.some((e) => e.kind === "payout_paid")).toBe(false);
  });

  it("shows paid lookups and background tasks", async () => {
    const { db, chat, user } = await setup("held");
    await db.insert(lookups).values({
      userId: user.id,
      chatId: chat.id,
      agentName: "Bank Check",
      agentAddress: CHILD,
      skill: "bank-check",
      feeUnits: 1000n,
      input: {},
      status: "answered",
      title: "HDFC branch found",
      payTx: "0.0.5@1793920999.000000001",
    });
    const [run] = await db
      .insert(agentRuns)
      .values({
        userId: user.id,
        chatId: chat.id,
        kind: "task",
        title: "Compare beaches",
        status: "running",
      })
      .returning();
    if (run)
      await db
        .insert(runEvents)
        .values({ runId: run.id, seq: 1, type: "step", payload: { label: "Researching" } });
    const ev = await chatLive(ctx(db, chat.id));
    expect(ev.find((e) => e.kind === "lookup")?.label).toBe(
      "Paid Bank Check 0.001 USDC for an answer",
    );
    expect(ev.find((e) => e.id === `run:${run?.id}`)?.state).toBe("now");
    expect(ev.find((e) => e.id === `run:${run?.id}:1`)).toMatchObject({
      label: "Researching",
      parent: `run:${run?.id}`,
    });
  });

  it("puts an agent's own sub-hire under the hire that caused it", async () => {
    const { db, chat, hire } = await setup("delivered");
    await db.insert(marketReceipts).values({
      kind: "hire",
      job: `0x${"f2".repeat(32)}`,
      task: `${SUBHIRE_PREFIX}${ESCROW}`,
      mandateId: "9",
      payer: "0.0.55",
      payTo: "0.0.66",
      amountUnits: 5000n,
      hederaTx: "0.0.55@1793921000.000000002",
      hcsSeq: 12,
      hcsTx: "0.0.9@1700000000.12",
    });
    const ev = await chatLive(ctx(db, chat.id));
    const sub = ev.find((e) => e.kind === "subhire");
    expect(sub).toMatchObject({
      actor: { name: "StayWise" },
      parent: `delivered:${hire.id}`,
      amountUnits: "5000",
      label: "StayWise hired another agent for 0.005 USDC",
    });
    expect(sub?.proofs.map((p) => p.kind)).toEqual(["tx", "mirror", "topic", "mirror"]);
  });

  it("survives a source that breaks, and takes extra sources", async () => {
    const { db, chat } = await setup("held");
    const logs: string[] = [];
    const ev = await chatLive(
      ctx(db, chat.id),
      [
        async () => {
          throw new Error("boom");
        },
        async () => [
          {
            id: "x",
            at: new Date().toISOString(),
            kind: "run",
            state: "done",
            actor: { kind: "agent", name: "Scout" },
            label: "Scout's books",
            proofs: [],
          },
        ],
      ],
      (l) => logs.push(l),
    );
    expect(ev.some((e) => e.id === "x")).toBe(true);
    expect(ev.some((e) => e.kind === "hire")).toBe(true);
    expect(logs[0]).toContain("a source failed");
  });
});
