import { link as linkClass } from "@/lib/books";

const chip =
  "rounded-full border border-line px-2.5 py-1 text-xs font-medium text-teal underline-offset-2 hover:underline";

/** The agent's proofs of who it is, one tap each: its ERC-8004 id, Hedera account, books topic and agent card. */
export function IdentityLinks({
  agentId,
  erc8004Url,
  hederaAccount,
  topic,
  cardUrl,
}: {
  agentId: string | null;
  erc8004Url: string | null;
  hederaAccount: string | null;
  topic: { id: string; hashscan: string };
  cardUrl: string;
}) {
  const items = [
    agentId && erc8004Url ? { label: `ERC-8004 #${agentId}`, url: erc8004Url } : null,
    hederaAccount
      ? {
          label: `Account ${hederaAccount}`,
          url: `https://hashscan.io/testnet/account/${hederaAccount}`,
        }
      : null,
    { label: `Books on HCS ${topic.id}`, url: topic.hashscan },
    { label: "Agent card", url: cardUrl },
  ].filter((x): x is { label: string; url: string } => x !== null);
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Where to check this agent">
      {items.map((i) => (
        <li key={i.url}>
          <a
            href={i.url}
            target="_blank"
            rel="noreferrer"
            className={`${chip} ${linkClass} inline-block no-underline`}
          >
            {i.label} ↗
          </a>
        </li>
      ))}
    </ul>
  );
}
