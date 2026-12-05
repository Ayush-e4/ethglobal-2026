"use client";

import { useEffect, useState } from "react";
import { api, type RunRef, type RunView } from "./api";
import {
  applyRunEvent,
  emptyRun,
  fromRunView,
  isFinished,
  parseRunEvent,
  type RunState,
} from "./runs";

/**
 * A task's live state: its saved state first, then its steps over SSE (GET /runs/:id/events).
 * The browser reconnects by itself and sends Last-Event-ID; if it gives up, we open it again
 * a few seconds later. Steps are numbered, so ones replayed after a reconnect change nothing.
 */
export function useRun(run: RunRef): RunState {
  const [state, setState] = useState<RunState>(emptyRun(run.status));
  const { id } = run;

  // The `run` chat event can announce a new status (e.g. it finished) while the card is open.
  useEffect(
    () => setState((s) => (isFinished(s.status) ? s : { ...s, status: run.status })),
    [run.status],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: one connection per run, not per status
  useEffect(() => {
    let live = true;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let current = emptyRun(run.status);
    const push = (next: RunState) => {
      current = next;
      if (live) setState(next);
    };
    const settle = () =>
      api<RunView>(`/runs/${id}`)
        .then((v) => {
          const saved = fromRunView(v);
          push({
            ...current,
            status: saved.status,
            result: saved.result ?? current.result,
            error: saved.error ?? current.error,
          });
        })
        .catch(() => {});
    const open = () => {
      source?.close();
      source = new EventSource(`/api/runs/${id}/events`, { withCredentials: true });
      source.onmessage = (m) => {
        const ev = parseRunEvent(m.data);
        if (!ev) return;
        push(applyRunEvent(current, ev));
        if (isFinished(current.status)) {
          source?.close();
          void settle();
        }
      };
      source.onerror = () => {
        if (source?.readyState === EventSource.CLOSED && live && !isFinished(current.status))
          retry = setTimeout(open, 4000);
      };
    };
    void settle().then(() => {
      if (live && !isFinished(current.status)) open();
    });
    return () => {
      live = false;
      clearTimeout(retry);
      source?.close();
    };
  }, [id]);

  return state;
}
