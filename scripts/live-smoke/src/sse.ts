// Server-Sent Events, the way apps/web/src/lib/stream.ts reads them: blocks end at a blank
// line, only `data:` lines matter, and a block that is not JSON is skipped.

export interface ChatEvent {
  type: string;
  [key: string]: unknown;
}

/** One SSE block (the text between blank lines) as a chat event, or null. */
export function parseBlock(block: string): ChatEvent | null {
  const data = block
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trimStart())
    .join("\n");
  if (!data) return null;
  try {
    const json: unknown = JSON.parse(data);
    if (!json || typeof json !== "object" || Array.isArray(json)) return null;
    const type = (json as { type?: unknown }).type;
    return typeof type === "string" ? (json as ChatEvent) : null;
  } catch {
    return null;
  }
}

/** Splits a buffer into complete blocks and what is left over (a block still arriving). */
export function splitBlocks(buffer: string): { blocks: string[]; rest: string } {
  const parts = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  return { blocks: parts, rest };
}

/** All events in a complete SSE text (used by tests and for non-streamed bodies). */
export function parseSse(text: string): ChatEvent[] {
  const { blocks, rest } = splitBlocks(text);
  return [...blocks, rest].flatMap((b) => {
    const e = parseBlock(b);
    return e ? [e] : [];
  });
}

/** Reads a fetch body to its end, calling `onEvent` for each event as its block completes. */
export async function readSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (e: ChatEvent) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    const { blocks, rest } = splitBlocks(buffer);
    buffer = rest;
    for (const b of blocks) {
      const e = parseBlock(b);
      if (e) onEvent(e);
    }
    if (done) {
      const last = parseBlock(buffer.replace(/\r\n/g, "\n"));
      if (last) onEvent(last);
      return;
    }
  }
}

/** What one reply amounted to: its words, its cards, and whether it ended well. */
export interface Turn {
  text: string;
  cards: Card[];
  done: boolean;
  error: string | null;
}

export interface Card {
  type: string;
  [key: string]: unknown;
}

export function foldEvents(events: ChatEvent[]): Turn {
  const turn: Turn = { text: "", cards: [], done: false, error: null };
  for (const e of events) {
    if (e.type === "text" && typeof e.delta === "string") turn.text += e.delta;
    else if (e.type === "card" && e.card && typeof e.card === "object")
      turn.cards.push(e.card as Card);
    else if (e.type === "done") turn.done = true;
    else if (e.type === "error") turn.error = typeof e.message === "string" ? e.message : "error";
  }
  return turn;
}
