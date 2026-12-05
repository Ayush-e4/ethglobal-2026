"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type MemoryMode, type MemoryView } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { SOURCE_WORDS, whenLearned } from "@/lib/settings";
import { PinIcon } from "../icons";
import { RetryLine } from "../LoadError";

const small =
  "press flex min-h-11 items-center rounded-[12px] px-2.5 text-[13px] font-semibold text-teal disabled:opacity-50 md:min-h-9";

/**
 * Everything it remembers about you: what it learned and when, with Edit, Pin (a pinned note is
 * never changed by the assistant) and Delete. Pending notes wait here for your OK.
 */
export function MemoryList({ memoryMode }: { memoryMode: MemoryMode }) {
  const [items, setItems] = useState<MemoryView[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<{ memories: MemoryView[] }>("/memories")
        .then((r) => {
          setItems(
            r.memories.filter((m) => m.status === "active" || m.status === "pending_confirm"),
          );
          setError(null);
        })
        .catch((err) => setError(friendly(err, "Couldn't load what it remembers."))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await fn();
      setEditing(null);
      await load();
    } catch (err) {
      setError(friendly(err, "That didn't work. Try again."));
    } finally {
      setBusy(null);
    }
  };

  if (!items) return error ? <RetryLine error={error} onRetry={load} /> : null;
  // Pinned first, then newest.
  const sorted = [...items].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt),
  );

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="font-semibold">What it remembers ({items.length})</h3>
      {items.length === 0 ? (
        <p className="text-ink-3">
          {memoryMode === "on"
            ? "Nothing yet. Tell it about yourself in a chat, or say “remember that…”."
            : "Memory isn't on, so nothing is being saved."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {sorted.map((m) => (
            <li key={m.id} className="flex flex-col gap-1.5 py-3">
              {editing?.id === m.id ? (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const content = editing.text.trim();
                    if (content)
                      void act(m.id, () =>
                        api(`/memories/${m.id}`, { method: "PATCH", body: { content } }),
                      );
                  }}
                >
                  <textarea
                    // biome-ignore lint/a11y/noAutofocus: opened by tapping Edit, to change the text at once
                    autoFocus
                    aria-label="Edit this note"
                    value={editing.text}
                    maxLength={500}
                    rows={2}
                    onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                    className="rounded-[14px] border-2 border-line px-3 py-2 text-base focus:border-violet"
                  />
                  <span className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busy === m.id || !editing.text.trim()}
                      className="press min-h-11 rounded-[14px] bg-teal px-4 font-semibold text-white disabled:opacity-50"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="press min-h-11 rounded-[14px] border-2 border-line px-4 font-semibold"
                    >
                      Cancel
                    </button>
                  </span>
                </form>
              ) : (
                <span className="flex items-start gap-2 text-[15px] leading-snug">
                  {m.pinned && <PinIcon size={15} className="mt-1 flex-none text-saffron-ink" />}
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m.content}</span>
                </span>
              )}
              <span className="text-xs text-muted">
                {SOURCE_WORDS[m.source]} · {whenLearned(m.createdAt)}
                {m.status === "pending_confirm" && " · waiting for your OK"}
              </span>
              {editing?.id !== m.id && (
                <span className="-ml-2.5 flex flex-wrap">
                  {m.status === "pending_confirm" && (
                    <button
                      type="button"
                      disabled={busy === m.id}
                      onClick={() =>
                        void act(m.id, () =>
                          api(`/memories/${m.id}`, { method: "PATCH", body: { status: "active" } }),
                        )
                      }
                      className={small}
                    >
                      Keep
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditing({ id: m.id, text: m.content })}
                    className={small}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-pressed={m.pinned}
                    disabled={busy === m.id}
                    onClick={() =>
                      void act(m.id, () =>
                        api(`/memories/${m.id}`, { method: "PATCH", body: { pinned: !m.pinned } }),
                      )
                    }
                    className={small}
                  >
                    {m.pinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete: ${m.content}`}
                    disabled={busy === m.id}
                    onClick={() =>
                      void act(m.id, () => api(`/memories/${m.id}`, { method: "DELETE" }))
                    }
                    className={`${small} !text-bad`}
                  >
                    Delete
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-bad">{error}</p>}
    </div>
  );
}
