import { type ConciergeEvent, ConciergeEventSchema } from "@app/shared";
import type { ChatFile, MemoryEvent, RunChatEvent } from "./brain";
import { ApiError, noAnswer, SIGNED_OUT_EVENT, saying } from "./errors";
import type { Photo } from "./photos";

/** Everything a reply can stream: the shared events, plus the brain's `memory` and `run`. */
export type StreamEvent = ConciergeEvent | MemoryEvent | RunChatEvent;

const MEMORY_OPS = ["add", "update", "supersede", "delete", "restore"];
const RUN_STATUSES = ["queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"];

/** The brain's own events, checked by hand (the shared schema doesn't know them yet). */
function brainEvent(e: unknown): MemoryEvent | RunChatEvent | null {
  if (!e || typeof e !== "object") return null;
  const o = e as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  if (o.type === "memory" && MEMORY_OPS.includes(String(o.op)) && str(o.id) && str(o.content))
    return o as unknown as MemoryEvent;
  if (o.type === "run" && str(o.id) && RUN_STATUSES.includes(String(o.status)))
    return {
      type: "run",
      id: String(o.id),
      title: str(o.title) ?? "Working on it",
      status: o.status,
    } as RunChatEvent;
  return null;
}

/**
 * Reads a Server-Sent Events body chunk by chunk and yields each concierge event as soon as
 * its block is complete. Blocks are separated by a blank line; only `data:` lines matter here.
 * Anything that doesn't parse as a known event is skipped rather than breaking the chat.
 */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = body
    .pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>)
    .getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (value) buffer += value.replace(/\r\n/g, "\n");
    let end = buffer.indexOf("\n\n");
    while (end !== -1) {
      const event = parseBlock(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
      if (event) yield event;
      end = buffer.indexOf("\n\n");
    }
    if (done) {
      const last = parseBlock(buffer);
      if (last) yield last;
      return;
    }
  }
}

export function parseBlock(block: string): StreamEvent | null {
  const data = block
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trimStart())
    .join("\n");
  if (!data) return null;
  try {
    const json: unknown = JSON.parse(data);
    const parsed = ConciergeEventSchema.safeParse(json);
    return parsed.success ? parsed.data : brainEvent(json);
  } catch {
    return null;
  }
}

/**
 * Sends a chat message and streams the reply's events. Not sent at all (offline, signed out,
 * refused) throws an ApiError in words before any event; a stream that drops part-way throws
 * something else, and the reply is still being made on the server.
 */
export async function* sendMessage(
  chatId: string,
  text: string,
  signal?: AbortSignal,
  photos: Photo[] = [],
  files: ChatFile[] = [],
) {
  const res = await fetch(`/api/chats/${chatId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text,
      images: photos.map((p) => p.image),
      ...(photos.length ? { thumbs: photos.map((p) => p.thumb) } : {}),
      ...(files.length ? { files } : {}),
    }),
    credentials: "same-origin",
    signal,
  }).catch((err) => {
    throw signal?.aborted ? err : noAnswer();
  });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.status === 401 && err.error === "signed_out")
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError(res.status, saying(res.status, err), err.error);
  }
  yield* readEvents(res.body);
}
