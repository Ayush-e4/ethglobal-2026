import type { Address, Hex } from "viem";
import type { EscrowState } from "./abi";

/** ERC-8183 JobStatus, by name (same order as the standard's enum). */
export const JOB_STATUSES = [
  "Open",
  "Funded",
  "Submitted",
  "Completed",
  "Rejected",
  "Expired",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** An escrow as `MandateClient.getEscrow` returns it. */
export interface EscrowLike {
  payee: Address;
  deliverBy: bigint;
  amount: bigint;
  deliveredAt: bigint;
  state: EscrowState | "none";
  resultHash: Hex;
}

/** The mandate behind it (who signs, whose money, which token). */
export interface MandateLike {
  owner: Address;
  agent: Address;
  token: Address;
}

/** An ERC-8183 job (numbers as decimal strings), plus what the standard has no field for. */
export interface Erc8183Job {
  id: string; // the escrow id as a uint256, decimal
  client: Address;
  provider: Address;
  evaluator: Address;
  description: string;
  budget: string;
  expiredAt: string;
  status: JobStatus;
  hook: Address;
  extensions: {
    escrowId: Hex;
    registryState: EscrowState;
    deliverable: Hex | null; // the hash passed to markDelivered
    paymentToken: Address;
    fundsOwner: Address;
    disputed: boolean;
  };
}

const ZERO = "0x0000000000000000000000000000000000000000" as const;

/**
 * Mirrors ShikigamiJobs8183: held is Funded (money is in from the start, so never Open),
 * delivered or disputed is Submitted, released is Completed, and a refund is Expired when nothing
 * was delivered and the deadline has passed, else Rejected. `now` is unix seconds.
 */
export function erc8183Status(
  e: Pick<EscrowLike, "state" | "deliveredAt" | "deliverBy">,
  now: number,
): JobStatus {
  switch (e.state) {
    case "held":
      return "Funded";
    case "released":
      return "Completed";
    case "refunded":
      return e.deliveredAt === 0n && BigInt(now) > e.deliverBy ? "Expired" : "Rejected";
    default:
      return "Submitted";
  }
}

/** The escrow as an ERC-8183 job; null if there is no such escrow. */
export function toErc8183Job(
  escrowId: Hex,
  escrow: EscrowLike,
  mandate: MandateLike,
  now = Math.floor(Date.now() / 1000),
): Erc8183Job | null {
  if (escrow.state === "none") return null;
  return {
    id: BigInt(escrowId).toString(),
    client: mandate.agent,
    provider: escrow.payee,
    evaluator: mandate.agent,
    description: "",
    budget: escrow.amount.toString(),
    expiredAt: escrow.deliverBy.toString(),
    status: erc8183Status(escrow, now),
    hook: ZERO,
    extensions: {
      escrowId,
      registryState: escrow.state,
      deliverable: escrow.deliveredAt === 0n ? null : escrow.resultHash,
      paymentToken: mandate.token,
      fundsOwner: mandate.owner,
      disputed: escrow.state === "disputed",
    },
  };
}
