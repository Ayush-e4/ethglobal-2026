import { formatUsdc } from "@app/shared";
import type { Card, LiveEvent } from "@app/shared";
import { and, eq, inArray } from "drizzle-orm";
import { lookups, messages, quotes } from "../db/schema";
import { agentActors, agentNamed, ASSISTANT } from "./actors";
import { txProofs } from "./links";
import type { LiveSource } from "./types";

/**
 * The agents' side of a chat: each signed quote the assistant showed (the market drops any offer
 * the agent's key didn't sign), and each paid lookup (a small fee to an agent, for an answer).
 */
export const marketEvents: LiveSource = async ({ db, chatId, net }) => {
  const out: LiveEvent[] = [];
  const replies = await db
    .select({ id: messages.id, cards: messages.cards, at: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.role, "assistant")));
  const shown = new Map<string, Date>(); // quote key → when it was shown
  for (const m of replies)
    for (const c of m.cards as Card[])
      if (c.type === "quotes") for (const q of c.quotes) shown.set(q.key, m.at);
  const quoted = shown.size
    ? await db
        .select()
        .from(quotes)
        .where(and(eq(quotes.chatId, chatId), inArray(quotes.key, [...shown.keys()])))
    : [];
  const asked = await db.select().from(lookups).where(eq(lookups.chatId, chatId));
  const actors = await agentActors(db, [
    ...quoted.map((q) => q.agentAddress),
    ...asked.map((l) => l.agentAddress),
  ]);
  for (const q of quoted) {
    const agent = agentNamed(actors, q.agentName, q.agentAddress);
    out.push({
      id: `quote:${q.key}`,
      at: (shown.get(q.key) ?? new Date()).toISOString(),
      kind: "quote",
      state: "done",
      actor: agent,
      counterparty: ASSISTANT,
      label: `${q.agentName} sent a signed quote`,
      detail: `${q.summary}. Signed with its own key; the market drops any offer that isn't.`,
      amountUnits: q.feeUnits.toString(),
      proofs: [],
    });
  }
  for (const l of asked) {
    const agent = agentNamed(actors, l.agentName, l.agentAddress);
    const paid = l.status === "answered" && l.payTx;
    out.push({
      id: `lookup:${l.id}`,
      at: l.createdAt.toISOString(),
      kind: "lookup",
      state: paid ? "done" : l.status === "failed" ? "bad" : "now",
      actor: ASSISTANT,
      counterparty: agent,
      label: paid
        ? `Paid ${l.agentName} ${formatUsdc(l.feeUnits)} USDC for an answer`
        : l.status === "failed"
          ? `${l.agentName} couldn't answer. Nothing was charged.`
          : `Waiting to ask ${l.agentName}: it needs a spending limit first`,
      detail: l.title ?? undefined,
      amountUnits: paid ? l.feeUnits.toString() : undefined,
      direction: paid ? "out" : undefined,
      proofs: l.payTx ? txProofs(net, l.payTx, "Payment on HashScan") : [],
    });
  }
  return out;
};
