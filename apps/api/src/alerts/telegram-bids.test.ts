import type { Card } from "@app/shared";
import { describe, expect, it } from "vitest";
import { bidsMessage } from "./telegram-bids";
import { cardMessages, quoteButton } from "./telegram-format";

type Quotes = Extract<Card, { type: "quotes" }>;
const key = (c: string) => `0x${c.repeat(32)}`;
const bid = (rank: number, total: string, reason: string) => ({
  rank,
  score: 80,
  winner: rank === 1,
  reason,
  totalUnits: total,
  parts: { price: 40, record: 15, time: 5, trust: 20 },
  record: { delivered: 0, problems: 0 },
});
const card = {
  type: "quotes",
  skill: "research",
  auction: { asked: 2, agentsBid: 2, left: [] },
  quotes: [
    {
      key: key("b2"),
      title: "Research brief · Scout",
      feeUnits: "13724",
      reply: "Hire Scout",
      bid: bid(2, "13724", "Lost: 37% pricier, a better record."),
    },
    {
      key: key("a1"),
      title: "A short research brief · Quill",
      feeUnits: "10000",
      reply: "Hire Quill",
      bid: bid(1, "10000", "Cheapest with a verified name."),
    },
  ],
} as unknown as Quotes;

describe("an auction in Telegram", () => {
  it("lists the bids in rank order with reasons and a Hire button each", () => {
    const m = bidsMessage(card, quoteButton);
    expect(m?.text).toContain("<b>2 agents bid</b> · 2 asked");
    expect(m?.text.indexOf("Quill")).toBeLessThan(m?.text.indexOf("Scout") ?? 0);
    expect(m?.text).toContain("Cheapest with a verified name.");
    expect(m?.text).toContain("Nothing is paid until you choose.");
    expect(m?.rows.map((r) => r[0]?.text)).toEqual(["Hire Quill · 0.01", "Hire Scout · 0.013724"]);
    expect(m?.rows[0]?.[0]?.callback_data).toBe(quoteButton(key("a1")));
  });

  it("is what the quotes card sends, and offers that are not bids keep their carousel", () => {
    const [sent] = cardMessages(card, null);
    expect(sent?.method).toBe("sendMessage");
    expect(bidsMessage({ ...card, auction: undefined } as Quotes, quoteButton)).toBeNull();
  });
});
