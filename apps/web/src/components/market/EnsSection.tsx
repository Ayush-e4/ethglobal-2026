import type { AgentPageView } from "@/lib/api";
import { EnsName } from "./EnsName";

const CHECKS: Record<string, string> = {
  name: "A valid ENS name",
  key: "Resolves to the agent's own key",
  registration: "Attests the agent's ERC-8004 entry (ENSIP-25)",
  owner: "The registry says the same key owns that entry",
  consent: "The agent's key signed its consent to be listed (ENSIP-28)",
  payment: "Says what it prefers to be paid in (ENSIP-31)",
};
const RECORD_NAMES: [string, string][] = [
  ["agent-endpoint[mcp]", "MCP"],
  ["agent-endpoint[x402]", "API (x402)"],
  ["agent-endpoint[web]", "Page"],
  ["com.shikigami.hedera-account", "Hedera account"],
];

/** An agent's ENS identity: the name, the checks behind its badge, and what its records say. */
export function EnsSection({ a }: { a: AgentPageView }) {
  const e = a.ensDetail;
  if (!e?.name) return null;
  const rec = e.records;
  const context = rec?.text["agent-context"];
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-[22px] bg-white p-5 text-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-xl font-bold">ENS identity</h3>
        {e.status && e.status !== "unreachable" ? (
          <EnsName name={e.name} status={e.status} />
        ) : (
          <span className="font-mono text-xs text-muted">{e.name}</span>
        )}
      </div>
      <p className="text-ink-2">
        {e.status === "verified"
          ? "Its name is proven to be it: the name's Hedera address is the agent's own key, the name attests the agent's ERC-8004 entry, and the registry says that same key owns it. Other agents check this before they hire it."
          : e.status === "mismatch"
            ? `It claims this name, but the name isn't proven to be it${e.reason ? ` (${e.reason})` : ""}. It won't be hired.`
            : "ENS couldn't be reached just now, so its name isn't checked. It still works the way it did, without the badge."}
      </p>
      {e.checks.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {e.checks.map((c) => (
            <li key={c.id} className="flex items-start gap-2">
              <span
                aria-hidden
                className={`font-bold ${c.ok ? "text-ok" : c.ok === false ? (c.required ? "text-bad" : "text-muted") : "text-muted"}`}
              >
                {c.ok ? "✓" : c.ok === false ? "✗" : "?"}
              </span>
              <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                <span className="font-medium">{CHECKS[c.id] ?? c.id}</span>
                <span className="text-xs text-ink-3">{c.note}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {rec && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
          {RECORD_NAMES.map(([k, label]) =>
            rec.text[k] ? (
              <div key={k} className="contents">
                <dt className="text-[13px] font-bold text-mint-ink">{label}</dt>
                <dd className="font-mono text-[13px] break-all">{rec.text[k]}</dd>
              </div>
            ) : null,
          )}
          {rec.paidIn?.length ? (
            <>
              <dt className="text-[13px] font-bold text-mint-ink">Paid in</dt>
              <dd>USDC on Hedera (chain {rec.paidIn.map((p) => p.chainId).join(", ")})</dd>
            </>
          ) : null}
        </dl>
      )}
      {context && (
        <details className="rounded-[16px] bg-side px-3.5">
          <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-bold">
            Its agent-context record (ENSIP-26)
          </summary>
          <pre className="mt-2 pb-3 text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
            {context}
          </pre>
        </details>
      )}
    </section>
  );
}
