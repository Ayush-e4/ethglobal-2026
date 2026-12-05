import { hashscanToken } from "@app/erc8004";
import { NETWORKS } from "@app/hedera";
import type { LiveProof } from "@app/shared";

/** Where the proof links point: HashScan for people, the mirror node for programs. */
export interface Net {
  network: "testnet" | "mainnet";
  topicId?: string | null;
}
export const TESTNET: Net = { network: "testnet" };

const hashscan = (n: Net) => NETWORKS[n.network].hashscanUrl;
const mirror = (n: Net) => NETWORKS[n.network].mirrorUrl;

/** A Hedera transaction on HashScan (`0.0.x@secs.nanos`, or a 0x EVM hash), with the mirror node's record of it. */
export function txProofs(n: Net, tx: string, label = "Transaction on HashScan"): LiveProof[] {
  const proofs: LiveProof[] = [{ kind: "tx", label, url: `${hashscan(n)}/transaction/${tx}` }];
  const at = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(tx);
  if (at)
    proofs.push({
      kind: "mirror",
      label: "Mirror node",
      url: `${mirror(n)}/api/v1/transactions/${at[1]}-${at[2]}-${at[3]}`,
    });
  else if (/^0x[0-9a-fA-F]{64}$/.test(tx))
    proofs.push({
      kind: "mirror",
      label: "Mirror node",
      url: `${mirror(n)}/api/v1/contracts/results/${tx}`,
    });
  return proofs;
}

/** One entry on the market's topic: its transaction on HashScan and the raw message from the mirror node. */
export function topicProofs(
  n: Net,
  seq: number | null | undefined,
  tx: string | null | undefined,
  what = "Public record",
) {
  if (!seq || !tx) return [];
  const proofs: LiveProof[] = [
    { kind: "topic", label: `${what} #${seq}`, url: `${hashscan(n)}/transaction/${tx}` },
  ];
  if (n.topicId)
    proofs.push({
      kind: "mirror",
      label: "Raw message",
      url: `${mirror(n)}/api/v1/topics/${n.topicId}/messages/${seq}`,
    });
  return proofs;
}

export const contractProof = (n: Net, id: string, label: string): LiveProof => ({
  kind: "contract",
  label,
  url: `${hashscan(n)}/contract/${id}`,
});

export const scheduleProof = (n: Net, id: string): LiveProof => ({
  kind: "schedule",
  label: `Schedule ${id}`,
  url: `${hashscan(n)}/schedule/${id}`,
});

/** An agent's ERC-8004 identity token on HashScan. */
export const erc8004Proof = (agentId: string): LiveProof => ({
  kind: "erc8004",
  label: `ERC-8004 identity #${agentId}`,
  url: hashscanToken(agentId),
});

/** One line of an agent's own books on its HCS topic: where it is on HashScan, and the raw message. */
export function booksProofs(
  n: Net,
  topicId: string,
  seq: number,
  timestamp: string,
  what = "Scout's books",
): LiveProof[] {
  return [
    { kind: "topic", label: `${what} #${seq}`, url: `${hashscan(n)}/transaction/${timestamp}` },
    {
      kind: "mirror",
      label: "Raw message",
      url: `${mirror(n)}/api/v1/topics/${topicId}/messages/${seq}`,
    },
  ];
}
