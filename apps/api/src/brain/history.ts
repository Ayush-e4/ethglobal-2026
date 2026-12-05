import { asc, inArray } from "drizzle-orm";
import { cardNote } from "../chats/history";
import type { Db } from "../db/client";
import { type Message, messageItems } from "../db/schema";
import type { Item } from "./types";

/**
 * The chat so far as model items. A message saved by this build replays the exact items the
 * model saw and made (reasoning included); one from before it replays from its text, with a
 * note for each card, as before. The message being answered now is left out: the caller adds it.
 */
const CODE_FRESH_MS = 15 * 60_000;

export async function replay(db: Db, rows: Message[], skipId?: string, max = 30): Promise<Item[]> {
  const take = rows.filter((m) => m.id !== skipId).slice(-max);
  if (take.length === 0) return [];
  const saved = await db
    .select()
    .from(messageItems)
    .where(
      inArray(
        messageItems.messageId,
        take.map((m) => m.id),
      ),
    )
    .orderBy(asc(messageItems.seq));
  const byMessage = new Map<string, Item[]>();
  for (const r of saved)
    byMessage.set(r.messageId, [...(byMessage.get(r.messageId) ?? []), r.item as Item]);
  return take.flatMap((m): Item[] => {
    // An earlier turn's code run is replayed while its container lives (it is reused, and not
    // billed again; checked live), and left out once it may have expired (~20 idle minutes): the
    // reply that used the result is still there.
    const fresh = Date.now() - new Date(m.createdAt).getTime() < CODE_FRESH_MS;
    const items = byMessage.get(m.id)?.filter((it) => fresh || it.type !== "code_interpreter_call");
    if (items?.length) return items;
    const text = [m.text, ...m.cards.map(cardNote)].filter(Boolean).join("\n\n") || "(no text)";
    return m.role === "user"
      ? [{ type: "message", role: "user", content: [{ type: "input_text", text }] }]
      : [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ];
  });
}
