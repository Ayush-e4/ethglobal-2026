import type { ChatMessage } from "./api";
import type { ChatItem } from "./thread-types";

export const fromSaved = (m: ChatMessage): ChatItem => ({
  id: m.id,
  uid: m.id,
  role: m.role,
  text: m.text,
  cards: m.cards,
  at: m.createdAt,
  proactive: m.proactive,
  runs: m.runs,
});

/**
 * The saved conversation, merged into what's on screen (the saved one is the truth for words,
 * ids and cards). What's already shown keeps its React key, its place and its live extras
 * (thinking, suggestions, a "not answered" mark), so nothing remounts or jumps: a reply that
 * answered a queued message stays under that message even when the server lists the queued
 * messages first. New saved messages go after the one they followed; a failed reply keeps its
 * "Try again", and a message that never reached the server stays at the end with its own.
 */
export function load(items: ChatItem[], messages: ChatMessage[]): ChatItem[] {
  const replies = new Map(items.filter((i) => i.role === "assistant").map((i) => [i.id, i]));
  const asks = items.filter((i) => i.role === "user" && !i.send?.unsent);
  const taken = new Set<ChatItem>();
  const loaded = messages.map((m) => {
    const saved = fromSaved(m);
    if (m.role === "user") {
      const mine = asks.find(
        (a) => !taken.has(a) && (a.id === m.id || (a.id.startsWith("u-") && a.text === m.text)),
      );
      if (!mine) return saved;
      taken.add(mine);
      const send = mine.send?.state === "stopped" ? mine.send : undefined; // "not answered"
      return { ...saved, uid: mine.uid, key: mine.key, send };
    }
    const old = replies.get(m.id);
    if (!old) return saved;
    const { uid, key, thinking, thinkingFor, suggestions, memories, stopped } = old;
    return { ...saved, uid, key, thinking, thinkingFor, suggestions, memories, stopped };
  });
  // On-screen order for what was on screen; anything new rides after the message it followed.
  const shown = new Set(items.map((i) => i.uid));
  const after = new Map<string, ChatItem[]>();
  let prev = "";
  for (const i of loaded) {
    if (shown.has(i.uid)) prev = i.uid;
    else after.set(prev, [...(after.get(prev) ?? []), i]);
  }
  const byUid = new Map(loaded.map((i) => [i.uid, i]));
  const unsent = new Set(items.filter((i) => i.send?.unsent).map((i) => i.key));
  const out = [...(after.get("") ?? [])];
  for (const i of items) {
    const saved = byUid.get(i.uid);
    if (saved) out.push(saved, ...(after.get(i.uid) ?? []));
    else if (i.role === "assistant" && i.error && i.retryable && !unsent.has(i.key)) out.push(i);
  }
  return [...out, ...items.filter((i) => i.key && unsent.has(i.key))];
}
