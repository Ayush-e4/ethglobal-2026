/**
 * "Sealed (post-quantum)": what was asked, and what comes back, is encrypted to this agent's key
 * (X25519 + ML-KEM-768), so only the agent can read it. `verified`: its ENS name commits to that key.
 */
export function SealedBadge({ status }: { status: "verified" | "unverified" }) {
  const tip =
    status === "verified"
      ? "Only this agent can read what you asked: it's encrypted to its key (hybrid post-quantum), and its ENS name vouches for that key. Hedera's public record keeps only a commitment."
      : "Only the holder of the agent's published key can read what you asked (hybrid post-quantum). The key comes from its own signed listing; its ENS name doesn't confirm it yet.";
  return (
    <span
      title={tip}
      className="inline-flex items-center gap-1 rounded-full bg-lavender px-2.5 py-0.5 text-xs font-bold whitespace-nowrap text-lavender-ink"
    >
      <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.6" />
      </svg>
      Sealed (post-quantum)
      {status === "unverified" && <span className="font-medium"> · key not on ENS</span>}
    </span>
  );
}
