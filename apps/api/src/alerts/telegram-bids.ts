import { type Card, formatUsdc } from "@app/shared";

type QuotesCard = Extract<Card, { type: "quotes" }>;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * An auction's bids as one Telegram message: the agents in rank order, each with its price and
 * the reason for its place, and a Hire button per bid. Null for offers that are not bids on a job
 * (a stay or a flight has its own carousel), so those keep their photos.
 */
export function bidsMessage(
  card: QuotesCard,
  button: (key: string) => string,
): { text: string; rows: { text: string; callback_data: string }[][] } | null {
  if (!card.auction || card.quotes.length === 0) return null;
  if (card.quotes.some((q) => !q.bid || q.itemTotal !== undefined)) return null;
  const bids = [...card.quotes].sort((a, b) => (a.bid?.rank ?? 99) - (b.bid?.rank ?? 99));
  const name = (title: string) => title.split(" · ")[1] ?? title;
  const price = (q: (typeof bids)[number]) => formatUsdc(BigInt(q.bid?.totalUnits ?? q.feeUnits));
  const n = card.auction.agentsBid;
  const lines = bids.map(
    (q) =>
      `${q.bid?.rank}. <b>${esc(name(q.title))}</b> · ${price(q)} test USDC\n    ${esc(q.bid?.reason ?? "")}`,
  );
  const left = card.auction.left.length
    ? `\nLeft out: ${card.auction.left.map((l) => `${esc(l.agent)} (${esc(l.why)})`).join(", ")}`
    : "";
  return {
    text: [
      `<b>${n} ${n === 1 ? "agent" : "agents"} bid</b> · ${card.auction.asked} asked`,
      ...lines,
      `${left}\nNothing is paid until you choose. Then it waits in escrow on Hedera.`.trim(),
    ].join("\n"),
    rows: bids.map((q) => [
      { text: `Hire ${name(q.title)} · ${price(q)}`.slice(0, 60), callback_data: button(q.key) },
    ]),
  };
}
