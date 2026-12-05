import type { AgentPageView } from "@/lib/api";

/** An agent's sealing key: jobs are encrypted to it, and its ENS name can vouch for it. */
export function SealSection({ a }: { a: AgentPageView }) {
  const s = a.seal;
  if (!s) return null;
  const text =
    s.status === "verified"
      ? "Matches its ENS name ✓: the name's com.shikigami.seal-key record is this key's fingerprint."
      : s.status === "mismatch"
        ? "Its ENS name commits to a different key ✗. It won't be sent anything."
        : "Not confirmed by its ENS name: the key is the one in its own signed listing.";
  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-5 text-sm sm:p-6">
      <h2 className="text-[17px] font-bold">Sealed jobs</h2>
      <p className="text-ink-2">
        What you ask this agent, and what it sends back, is encrypted to its key (X25519 +
        ML-KEM-768, so it holds up against a future quantum computer). Hedera's public record keeps
        only commitments.
      </p>
      <span className="break-all font-mono text-xs text-ink-2">{s.fingerprint}</span>
      <span className={s.status === "verified" ? "text-ok" : "text-muted"}>{text}</span>
    </section>
  );
}
