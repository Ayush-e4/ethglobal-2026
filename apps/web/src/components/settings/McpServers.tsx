"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { labelProblem, type McpList, type McpServerView, toLabel, urlProblem } from "@/lib/mcp";
import { SectionRetry } from "../LoadError";
import { McpServerRow } from "./McpServerRow";

const input =
  "min-h-11 rounded-[14px] border-2 border-line bg-white px-3 text-base focus:border-violet";

/**
 * Connected tools (MCP): the person's own MCP servers, which the assistant can use in their chats.
 * Add one (a name, its https address, a token if it needs one), test it to see what it offers,
 * turn it on, and choose which tools may run without asking; every other tool asks in the chat.
 */
export function McpServers() {
  const [list, setList] = useState<McpList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ label: "", url: "", token: "" });
  const [named, setNamed] = useState(false); // the person typed a name: stop suggesting one
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // just added: test it at once

  const load = useCallback(
    () =>
      api<McpList>("/settings/mcp")
        .then((r) => {
          setList(r);
          setError(null);
        })
        .catch((err) => setError(friendly(err, "Couldn't load your connected tools."))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!list && error)
    return <SectionRetry label="Connected tools (MCP)" error={error} onRetry={load} />;
  if (!list) return null;

  const replace = (s: McpServerView | null, id: string) =>
    setList((l) =>
      l
        ? {
            ...l,
            servers: s
              ? l.servers.map((x) => (x.id === id ? s : x))
              : l.servers.filter((x) => x.id !== id),
          }
        : l,
    );

  const problem = labelProblem(form.label) ?? urlProblem(form.url.trim());
  const add = async () => {
    if (problem) return setFormError(problem);
    setBusy(true);
    setFormError(null);
    try {
      const made = await api<McpServerView>("/settings/mcp", {
        method: "POST",
        body: {
          label: form.label,
          url: form.url.trim(),
          ...(form.token.trim() ? { token: form.token.trim() } : {}),
        },
      });
      setList((l) => (l ? { ...l, servers: [...l.servers, made] } : l));
      setForm({ label: "", url: "", token: "" });
      setNamed(false);
      setAdding(false);
      setFresh(made.id);
    } catch (err) {
      setFormError(friendly(err, "Couldn't add it. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const on = list.servers.filter((s) => s.enabled).length;
  return (
    <section
      id="tools"
      aria-label="Connected tools (MCP)"
      className="flex scroll-mt-20 flex-col gap-4 rounded-[24px] bg-side p-4 text-sm sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-bold">Connected tools (MCP)</h2>
        <p className="leading-relaxed text-ink-3">
          Let the assistant use your own MCP servers in your chats. It asks before each tool runs,
          unless you say a tool can run without asking. What a tool returns is treated as outside
          information: it can't make the assistant pay anyone. Up to {list.maxEnabled} on at a time.
        </p>
      </div>

      {list.servers.length > 0 && (
        <ul className="flex flex-col divide-y divide-line">
          {list.servers.map((s) => (
            <McpServerRow
              key={s.id}
              server={s}
              canEnable={s.enabled || on < list.maxEnabled}
              canStoreTokens={list.canStoreTokens}
              testNow={fresh === s.id}
              onChange={(next) => replace(next, s.id)}
            />
          ))}
        </ul>
      )}

      {adding ? (
        <div className="flex flex-col gap-2.5 rounded-[16px] bg-white p-3">
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Name</span>
            <input
              value={form.label}
              onChange={(e) => {
                setNamed(true);
                setForm((f) => ({ ...f, label: toLabel(e.target.value) }));
              }}
              placeholder="e.g. wiki"
              maxLength={32}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Server address</span>
            <input
              value={form.url}
              inputMode="url"
              onChange={(e) => {
                const url = e.target.value;
                setForm((f) => {
                  const host = /^https:\/\/([^/.]+)/.exec(url)?.[1] ?? "";
                  return { ...f, url, label: named ? f.label : toLabel(host) };
                });
              }}
              placeholder="https://mcp.example.com/mcp"
              className={input}
            />
          </label>
          {list.canStoreTokens && (
            <label className="flex flex-col gap-1">
              <span className="font-semibold">Token (optional)</span>
              <input
                type="password"
                autoComplete="off"
                value={form.token}
                onChange={(e) => setForm((f) => ({ ...f, token: e.target.value }))}
                placeholder="Sent as the Authorization header"
                className={input}
              />
              <span className="text-xs text-muted">
                Stored encrypted, sent only to this server, never shown again.
              </span>
            </label>
          )}
          {formError && (
            <p role="alert" className="text-bad">
              {formError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void add()}
              className="press min-h-11 rounded-[14px] bg-teal px-4 font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Adding…" : "Add and test"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setFormError(null);
              }}
              className="press min-h-11 rounded-[14px] border-2 border-line bg-white px-4 font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="press flex min-h-11 items-center self-start rounded-[14px] border-2 border-line bg-white px-4 font-semibold"
        >
          Add a server
        </button>
      )}
      {error && <p className="text-bad">{error}</p>}
    </section>
  );
}
