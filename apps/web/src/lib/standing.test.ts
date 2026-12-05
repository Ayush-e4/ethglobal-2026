import { CardSchema } from "@app/shared";
import { describe, expect, it } from "vitest";
import { isLive, standingSpend, standingStatus, standingTerms } from "./standing";
import { sendMessage } from "./stream";

describe("standing order lines", () => {
  it("say where it stands, with the next check only while it runs", () => {
    expect(standingStatus({ status: "proposed", nextRunAt: null })).toBe(
      "Waiting for you to tap Start",
    );
    expect(standingStatus({ status: "active", nextRunAt: "2026-12-05T10:10:00Z" })).toMatch(
      /^Running · next check /,
    );
    expect(standingStatus({ status: "paused", nextRunAt: "2026-12-05T10:10:00Z" })).toBe("Paused");
    expect(standingStatus({ status: "done", nextRunAt: null })).toBe("Done");
  });

  it("say what it spent against its ceiling, keeping a lookup's tiny fee", () => {
    expect(standingSpend({ runs: 3, spentUnits: "6000", budgetUnits: "20000" })).toBe(
      "3 runs · 0.006 of 0.02 test USDC",
    );
    expect(standingSpend({ runs: 1, spentUnits: "2000", budgetUnits: "20000" })).toBe(
      "1 run · 0.002 of 0.02 test USDC",
    );
    expect(
      standingTerms({
        feeUnits: "2000",
        maxRuns: 10,
        budgetUnits: "20000",
        endsAt: "2026-12-12T10:00:00Z",
      }),
    ).toMatch(/^0\.002 test USDC a run, at most 10 runs \(0\.02 test USDC in all\), until /);
  });

  it("only running, paused and proposed ones are read again", () => {
    expect(["proposed", "active", "paused"].every((s) => isLive(s as never))).toBe(true);
    expect(["done", "stopped", "declined"].some((s) => isLive(s as never))).toBe(false);
  });

  it("Start goes with the message, and the card parses", async () => {
    let body = "";
    const doFetch = (async (_url: string, init: RequestInit) => {
      body = String(init.body);
      return new Response(
        new Blob(['data: {"type":"turn","id":"t1","state":"queued"}\n\n']).stream(),
      );
    }) as unknown as typeof fetch;
    const answer = { id: "00000000-0000-4000-8000-000000000001", start: true };
    for await (const _ of sendMessage(
      "c1",
      { text: "Start the standing order: ETH.", clientId: "id-1", standingOrder: answer },
      undefined,
      doFetch,
      [],
    ));
    expect(JSON.parse(body)).toMatchObject({ standingOrder: answer });
    const card = {
      type: "standing_order",
      id: answer.id,
      title: "ETH below 3,000 USDC",
      agentName: "Uniswap Price",
      skill: "uniswap-price",
      schedule: "every 10 minutes",
      condition: "Tells you once when Price is below 3,000, then stops.",
      feeUnits: "2000",
      maxRuns: 10,
      budgetUnits: "20000",
      endsAt: "2026-12-12T10:00:00.000Z",
    };
    expect(CardSchema.safeParse(card).success).toBe(true);
  });
});
