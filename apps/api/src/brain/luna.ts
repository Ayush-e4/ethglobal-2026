import OpenAI from "openai";
import { EMBEDDING_MODEL, MODEL } from "./config";
import { LunaError, transientCode } from "./loop/retry";
import type { Item, Luna, LunaEvent, LunaRequest, LunaResponse } from "./types";

/** The loose shape of the stream events we read (the SDK's own union is much bigger). */
interface RawEvent {
  type: string;
  delta?: string;
  summary_index?: number;
  code?: string | null;
  message?: string;
  item?: Item & {
    action?: { type?: string; query?: string; queries?: string[]; url?: string };
    server_label?: string;
    name?: string;
  };
  response?: LunaResponse & { error?: { code?: string; message?: string } | null };
}

const CONNECT_TIMEOUT_MS = 60_000; // until the stream's first byte
const IDLE_TIMEOUT_MS = 120_000; // no event for this long: the stream is stuck (code can run a while)
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** What a web search is doing, in a few words: its query, or the site it opened. */
function searchDetail(item: RawEvent["item"]): string | undefined {
  const a = item?.action;
  if (!a) return undefined;
  if (a.type === "search") return a.queries?.[0] ?? a.query ?? undefined;
  if (a.url) {
    try {
      return new URL(a.url).hostname;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** SDK errors as `LunaError`s that say whether a retry could help (the loop decides). */
function wrap(err: unknown): unknown {
  if (err instanceof LunaError || err instanceof OpenAI.APIUserAbortError) return err;
  if (err instanceof OpenAI.APIConnectionError)
    return new LunaError(err.message || "could not reach the model", { transient: true });
  if (err instanceof OpenAI.APIError) {
    const status = typeof err.status === "number" ? err.status : undefined;
    const transient = status
      ? status === 408 || status === 409 || status === 429 || status >= 500
      : transientCode(err.code);
    return new LunaError(err.message, { transient, status });
  }
  return err;
}

/**
 * The real OpenAI client, behind the small `Luna` interface. This is the only place the model
 * name is attached to a request. Built lazily: without OPENAI_API_KEY the app still starts, and
 * a chat reply says why it can't answer. The SDK's own retries are off for streams: the turn loop
 * retries, because only it knows whether anything reached the person yet.
 */
export function openAiLuna(client?: OpenAI): Luna {
  let c = client;
  const api = () => {
    if (!c) {
      if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
      c = new OpenAI();
    }
    return c;
  };
  const body = (req: LunaRequest) => ({ ...req, model: MODEL }) as never;
  return {
    async *stream(req, signal): AsyncGenerator<LunaEvent> {
      // Our own controller: the turn's Stop aborts it, and so does a stream that goes quiet.
      const ctrl = new AbortController();
      const onStop = () => ctrl.abort(signal?.reason);
      signal?.addEventListener("abort", onStop, { once: true });
      let idle = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          idle = true;
          ctrl.abort();
        }, IDLE_TIMEOUT_MS);
      };
      try {
        arm();
        const events = (await api().responses.create(
          { ...(body(req) as object), stream: true } as never,
          { signal: ctrl.signal, maxRetries: 0, timeout: CONNECT_TIMEOUT_MS },
        )) as unknown as AsyncIterable<RawEvent>;
        for await (const e of events) {
          arm();
          if (e.type === "response.output_text.delta" && e.delta)
            yield { type: "text", delta: e.delta };
          else if (e.type === "response.reasoning_summary_text.delta" && e.delta)
            yield { type: "thinking", delta: e.delta };
          else if (e.type === "response.reasoning_summary_part.added" && (e.summary_index ?? 0) > 0)
            yield { type: "thinking", delta: "\n\n" };
          else if (
            (e.type === "response.output_item.added" || e.type === "response.output_item.done") &&
            e.item?.type === "web_search_call"
          ) {
            const detail = searchDetail(e.item);
            if (e.type === "response.output_item.added" || detail) yield { type: "search", detail };
          } else if (
            e.type === "response.output_item.added" &&
            e.item?.type === "code_interpreter_call"
          )
            yield { type: "code" };
          else if (
            e.type === "response.output_item.added" &&
            (e.item?.type === "mcp_call" || e.item?.type === "mcp_list_tools")
          )
            yield {
              type: "mcp",
              server: String(e.item.server_label ?? ""),
              ...(e.item.type === "mcp_call" ? { tool: String(e.item.name ?? "") } : {}),
            };
          else if (e.type === "response.completed" || e.type === "response.incomplete") {
            if (e.response) yield { type: "done", response: e.response };
          } else if (e.type === "response.failed") {
            const er = e.response?.error;
            throw new LunaError(er?.message ?? "the model failed", {
              transient: transientCode(er?.code),
            });
          } else if (e.type === "error")
            throw new LunaError(e.message ?? "the model stream failed", {
              transient: transientCode(e.code),
            });
        }
      } catch (err) {
        if (idle && !signal?.aborted)
          throw new LunaError("the model stream went quiet", { transient: true });
        throw wrap(err);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onStop);
      }
    },
    async complete(req) {
      return (await api().responses.create(body(req))) as unknown as LunaResponse;
    },
    async embed(texts) {
      const res = await api().embeddings.create({ model: EMBEDDING_MODEL, input: texts });
      return res.data.map((d) => d.embedding);
    },
    async containerFile(containerId, fileId) {
      try {
        const res = await api().containers.files.content.retrieve(fileId, {
          container_id: containerId,
        });
        if (Number(res.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) return null;
        const bytes = new Uint8Array(await res.arrayBuffer());
        return bytes.byteLength > MAX_FILE_BYTES ? null : { bytes };
      } catch {
        return null; // expired container, unknown file: the route says it's gone
      }
    },
  };
}
