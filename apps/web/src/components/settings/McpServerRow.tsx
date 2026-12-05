"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { hostOf, type McpServerView, type McpTest, toggled } from "@/lib/mcp";

const btn =
  "press flex min-h-11 items-center rounded-[12px] px-2.5 text-[13px] font-semibold text-teal disabled:opacity-50 md:min-h-9";
const input =
  "min-h-11 flex-1 rounded-[14px] border-2 border-line bg-white px-3 text-base focus:border-violet";

/**
 * One connected server: on or off, test it (lists its tools), choose which tools may run without
 * asking, replace or remove its token, delete it. Tool names and descriptions are the server's
 * own words, shown as plain text.
 */
export function McpServerRow({
  server: s,
  canEnable,
  canStoreTokens,
  testNow,
  onChange,
}: {
  server: McpServerView;
  canEnable: boolean;
  canStoreTokens: boolean;
  testNow: boolean;
  onChange: (next: McpServerView | null) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [token, setToken] = useState<string | null>(null); // replacing it
  const [confirm, setConfirm] = useState(false);
  const tested = useRef(false);

  /** Runs one action at a time; true if it worked (else its error is shown). */
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setMessage(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setMessage({ ok: false, text: friendly(err, "That didn't work. Try again.") });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const patch = (body: Record<string, unknown>) =>
    run("save", async () => {
      onChange(await api<McpServerView>(`/settings/mcp/${s.id}`, { method: "PATCH", body }));
    });
  const test = () =>
    run("test", async () => {
      const r = await api<McpTest>(`/settings/mcp/${s.id}/test`, { method: "POST" });
      if (!r.ok) return setMessage({ ok: false, text: r.message });
      onChange(r.server);
      const n = r.server.tools?.length ?? 0;
      setMessage({ ok: true, text: `Connected: ${n} tool${n === 1 ? "" : "s"}.` });
    });

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, right after it was added
  useEffect(() => {
    if (testNow && !tested.current) {
      tested.current = true;
      void test();
    }
  }, [testNow]);

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="font-mono text-[15px] font-semibold">{s.label}</span>
          <span className="text-xs text-muted [overflow-wrap:anywhere]">
            {hostOf(s.url)}
            {s.hasToken ? " · token saved" : ""}
          </span>
        </span>
        <label className="flex min-h-11 flex-none items-center gap-2 font-semibold">
          {s.enabled ? "On" : "Off"}
          <input
            type="checkbox"
            role="switch"
            aria-checked={s.enabled}
            checked={s.enabled}
            disabled={!!busy || (!s.enabled && !canEnable)}
            onChange={(e) => void patch({ enabled: e.target.checked })}
            className="size-5 accent-teal"
          />
        </label>
      </div>
      {!s.enabled && !canEnable && (
        <p className="text-xs text-muted">Turn another server off to turn this one on.</p>
      )}

      {s.tools === null ? (
        <p className="text-ink-3">Not tested yet: test it to see the tools it offers.</p>
      ) : s.tools.length === 0 ? (
        <p className="text-ink-3">It offers no tools.</p>
      ) : (
        <ul aria-label={`Tools on ${s.label}`} className="flex flex-col gap-1.5">
          {s.tools.map((t) => (
            <li
              key={t.name}
              className="flex items-start justify-between gap-3 rounded-[12px] bg-white px-3 py-2"
            >
              <span className="flex min-w-0 flex-col">
                <span className="font-mono text-[13px] font-semibold [overflow-wrap:anywhere]">
                  {t.name}
                </span>
                {t.description && (
                  <span className="line-clamp-2 text-xs text-ink-3">{t.description}</span>
                )}
                {t.readOnly && (
                  <span className="text-xs text-muted">The server says it only reads</span>
                )}
              </span>
              <label className="flex flex-none items-center gap-1.5 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={s.autoTools.includes(t.name)}
                  disabled={!!busy}
                  onChange={(e) =>
                    void patch({ autoTools: toggled(s.autoTools, t.name, e.target.checked) })
                  }
                  className="size-4 accent-teal"
                />
                Run without asking
              </label>
            </li>
          ))}
        </ul>
      )}

      {token !== null && (
        <div className="flex flex-wrap gap-2">
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="New token"
            aria-label={`New token for ${s.label}`}
            className={input}
          />
          <button
            type="button"
            disabled={!!busy || !token.trim()}
            onClick={() => void patch({ token: token.trim() }).then((ok) => ok && setToken(null))}
            className="press min-h-11 rounded-[14px] bg-teal px-4 font-semibold text-white disabled:opacity-50"
          >
            Save token
          </button>
        </div>
      )}

      <span className="-ml-2.5 flex flex-wrap">
        <button type="button" disabled={!!busy} onClick={() => void test()} className={btn}>
          {busy === "test" ? "Testing…" : s.tools === null ? "Test connection" : "Test again"}
        </button>
        {canStoreTokens && token === null && (
          <button type="button" disabled={!!busy} onClick={() => setToken("")} className={btn}>
            {s.hasToken ? "Replace token" : "Add a token"}
          </button>
        )}
        {s.hasToken && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void patch({ token: null })}
            className={btn}
          >
            Remove token
          </button>
        )}
        {confirm ? (
          <>
            <button
              type="button"
              disabled={!!busy}
              onClick={() =>
                void run("delete", async () => {
                  await api(`/settings/mcp/${s.id}`, { method: "DELETE" });
                  onChange(null);
                })
              }
              className={`${btn} !text-bad`}
            >
              Yes, remove {s.label}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className={btn}>
              Keep it
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => setConfirm(true)}
            className={`${btn} !text-bad`}
          >
            Remove
          </button>
        )}
      </span>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-ok" : "text-bad"}>
          {message.text}
        </p>
      )}
    </li>
  );
}
