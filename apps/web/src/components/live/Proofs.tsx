import type { LiveProof } from "@app/shared";

/** Links anyone can open to check an event: HashScan, the mirror node, an agent's identity. */
export function Proofs({
  proofs,
  tone = "light",
}: {
  proofs: LiveProof[];
  tone?: "light" | "dark";
}) {
  if (!proofs.length) return null;
  const look =
    tone === "dark"
      ? "border-white/20 text-white/85 hover:bg-white/10"
      : "border-line text-violet hover:border-violet hover:bg-lavender";
  return (
    <ul className="flex flex-wrap gap-1.5">
      {proofs.map((p) => (
        <li key={p.url}>
          <a
            href={p.url}
            target="_blank"
            rel="noreferrer"
            className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium ${look}`}
          >
            {p.label}
            <span aria-hidden className="text-[10px]">
              ↗
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
