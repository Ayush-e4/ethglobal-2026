/** An agent's ENS name with whether it's proven to be that agent (name → ERC-8004 → its key). */
export function EnsName({
  name,
  status,
  link = true,
}: {
  name: string;
  status: "verified" | "mismatch";
  link?: boolean;
}) {
  const ok = status === "verified";
  const label = (
    <span
      title={
        ok
          ? "Verified on ENS: this name resolves to the agent's own key and to its ERC-8004 identity on Hedera"
          : "This agent claims this ENS name, but the name is not proven to be it"
      }
      className={`inline-flex items-center gap-1 rounded-full px-2 py-px font-mono text-[11px] font-semibold ${ok ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}
    >
      <span aria-hidden>{ok ? "✓" : "✗"}</span>
      {name}
      {!ok && <span className="font-sans font-medium"> (not verified)</span>}
    </span>
  );
  return link ? (
    <a
      href={`https://sepolia.app.ens.domains/${name}`}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
    >
      {label}
    </a>
  ) : (
    label
  );
}
