import type { ConciergeEvent } from "@app/shared";
import type { Luna, LunaRequest, LunaResponse } from "../types";
import { backoffMs, isTransient, LunaError, sleep } from "./retry";
import { hostedStatus, mcpStatus } from "./status";

export interface RoundIo {
  luna: Luna;
  emit: (e: ConciergeEvent) => void;
  signal?: AbortSignal;
  retryBaseMs: number;
  retries?: number; // default 2
}

/** `text` is what this round streamed to the person (also on a stop or a failure). */
export type RoundResult =
  | { kind: "ok"; response: LunaResponse; text: string }
  | { kind: "stopped"; text: string }
  | { kind: "failed"; text: string; error: unknown };

/**
 * One model round-trip, streamed: text and the reasoning summary ("thinking") go to the person as
 * they come, hosted tools show a status (the search query as its detail). A transient failure is
 * retried (jittered backoff) only while nothing has streamed yet and only if `canRetry` (no
 * money moved this turn). Stop aborts the stream at once: that's a safe point.
 */
export async function modelRound(
  io: RoundIo,
  req: LunaRequest,
  canRetry: boolean,
): Promise<RoundResult> {
  const retries = canRetry ? (io.retries ?? 2) : 0;
  for (let attempt = 0; ; attempt++) {
    let text = "";
    let streamed = false;
    let response: LunaResponse | null = null;
    try {
      for await (const e of io.luna.stream(req, io.signal)) {
        if (io.signal?.aborted) return { kind: "stopped", text };
        if (e.type === "text") {
          text += e.delta;
          streamed = true;
          io.emit({ type: "text", delta: e.delta });
        } else if (e.type === "thinking") {
          streamed = true;
          io.emit({ type: "thinking", delta: e.delta });
        } else if (e.type === "search")
          io.emit({ type: "status", ...hostedStatus("web_search", e.detail) });
        else if (e.type === "code")
          io.emit({ type: "status", ...hostedStatus("code_interpreter") });
        else if (e.type === "mcp") io.emit({ type: "status", ...mcpStatus(e.server, e.tool) });
        else response = e.response;
      }
      if (response) return { kind: "ok", response, text };
      if (io.signal?.aborted) return { kind: "stopped", text };
      throw new LunaError("the model sent no response", { transient: true });
    } catch (error) {
      if (io.signal?.aborted) return { kind: "stopped", text };
      if (streamed || attempt >= retries || !isTransient(error))
        return { kind: "failed", text, error };
      await sleep(backoffMs(attempt, io.retryBaseMs), io.signal);
      if (io.signal?.aborted) return { kind: "stopped", text: "" };
    }
  }
}
