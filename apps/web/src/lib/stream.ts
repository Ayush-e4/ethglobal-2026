import {
  type ConciergeEvent,
  ConciergeEventSchema,
  type McpApproval,
  type StandingAnswer,
} from "@app/shared";
import type { ChatFile, MemoryEvent, RunChatEvent } from "./brain";
import { ApiError, noAnswer, SIGNED_OUT_EVENT, saying } from "./errors";
import { type FilesCard, toFilesCard } from "./files-card";
import type { Photo } from "./photos";

/** A card the shared schema doesn't know yet (the code interpreter's files). */
export interface FilesCardEvent {
  type: "card";
  card: FilesCard;
}

/** Everything a reply can stream: the shared events, the brain's `memory` and `run`, files. */
export type StreamEvent = ConciergeEvent | MemoryEvent | RunChatEvent | FilesCardEvent;

/** One SSE message: the event, and its place in the turn's log (`id: <seq>`), when it has one. */
export interface Frame {
  seq: number | null;
  event: StreamEvent;
}

const MEMORY_OPS = ["add", "update", "supersede", "delete", "restore"];
const RUN_STATUSES = ["queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"];

/** Events the shared schema doesn't know (yet), checked by hand. */
function brainEvent(e: unknown): MemoryEvent | RunChatEvent | FilesCardEvent | null {
  if (!e || typeof e !== "object") return null;
  const o = e as Record<string, unknown>;
  if (o.type === "card") {
    const card = toFilesCard(o.card);
    return card ? { type: "card", card } : null;
  }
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
 * Reads a Server-Sent Events body chunk by chunk and yields each frame as soon as its block is
 * complete. Blocks are separated by a blank line; `id:` and `data:` lines matter here. Anything
 * that doesn't parse as a known event is skipped rather than breaking the chat.
 */
export async function* readFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const reader = body
    .pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>)
    .getReader();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) buffer = (buffer + value).replace(/\r\n/g, "\n"); // a CRLF split across chunks too
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const frame = parseFrame(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (frame) yield frame;
        end = buffer.indexOf("\n\n");
      }
      if (done) {
        const last = parseFrame(buffer);
        if (last) yield last;
        return;
      }
    }
  } finally {
    reader.cancel().catch(() => {}); // stop reading a stream we left early (stopped, reconnecting)
  }
}

/** Just the events (no sequence numbers): for callers that don't resume. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  for await (const f of readFrames(body)) yield f.event;
}

/** `id: 12` → 12; anything else (none, "abc", -1) → null. */
const seqOf = (v: string | undefined) => {
  if (v === undefined || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
};

export function parseFrame(block: string): Frame | null {
  let id: string | undefined;
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    else if (line.startsWith("id:")) id = line.slice(3).trim();
  }
  if (!data.length) return null;
  try {
    const json: unknown = JSON.parse(data.join("\n"));
    const parsed = ConciergeEventSchema.safeParse(json);
    const event = parsed.success ? parsed.data : brainEvent(json);
    return event ? { seq: seqOf(id), event } : null;
  } catch {
    return null;
  }
}

export function parseBlock(block: string): StreamEvent | null {
  return parseFrame(block)?.event ?? null;
}

/** A message on its way: the words, photos, a file, and the client's id for this one send. */
export interface Outgoing {
  text: string;
  photos?: Photo[];
  files?: ChatFile[];
  clientId: string;
  mcpApproval?: McpApproval; // an answer to a connected tool's approval card
  standingOrder?: StandingAnswer; // Start / Not now on a standing order card
}

/** Waits between tries of a POST that never reached the server (the same clientId each time). */
export const POST_RETRIES = [700, 2000, 5000];

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });

/**
 * Sends a chat message and streams its turn's frames. A POST that never got an answer (offline,
 * the connection dropped) is tried again with the same `clientId`, so the server attaches it to
 * the same turn instead of starting a second. Not sent at all (signed out, refused, still
 * offline) throws an ApiError in words before any event; a stream that drops part-way throws
 * something else, and the reply is still being made on the server.
 */
export async function* sendMessage(
  chatId: string,
  msg: Outgoing,
  signal?: AbortSignal,
  doFetch: typeof fetch = (...a) => fetch(...a),
  waits: number[] = POST_RETRIES,
): AsyncGenerator<Frame> {
  const photos = msg.photos ?? [];
  const body = JSON.stringify({
    text: msg.text,
    images: photos.map((p) => p.image),
    ...(photos.length ? { thumbs: photos.map((p) => p.thumb) } : {}),
    ...(msg.files?.length ? { files: msg.files } : {}),
    clientId: msg.clientId,
    ...(msg.mcpApproval ? { mcpApproval: msg.mcpApproval } : {}),
    ...(msg.standingOrder ? { standingOrder: msg.standingOrder } : {}),
  });
  let res: Response | null = null;
  for (const wait of [...waits, -1]) {
    try {
      res = await doFetch(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        credentials: "same-origin",
        signal,
      });
      break;
    } catch (err) {
      if (signal?.aborted) throw err;
      if (wait < 0) throw noAnswer();
      await sleep(wait, signal);
    }
  }
  if (!res) throw noAnswer();
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.status === 401 && err.error === "signed_out")
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError(res.status, saying(res.status, err), err.error);
  }
  yield* readFrames(res.body);
}
