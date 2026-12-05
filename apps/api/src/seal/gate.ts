import type { SealKeypair } from "@app/seal";
import type { Hire } from "../db/schema";
import { HireError } from "../hiring/errors";
import type { SealKey } from "./keys";

export type { SealKey };

/**
 * The key to seal a booking to, if the agent has one. If its ENS name commits to a different key
 * nothing is sent and nothing is paid. A failed lookup means "no key": the plain path.
 */
export async function sealFor(
  sealKey: ((agentAddress: string) => Promise<SealKey>) | undefined,
  agentName: string,
  agentAddress: string,
): Promise<SealKey> {
  const seal = (await sealKey?.(agentAddress).catch(() => null)) ?? { status: "none" as const };
  if (seal.status === "mismatch")
    throw new HireError(
      `${agentName}'s sealing key is not the one its ENS name commits to, so nothing was sent. Nothing was charged.`,
    );
  return seal;
}

/** A hire as `hire()` returns it: the row, and whether it was booked sealed. */
export type SealedHire = Hire & { sealed?: "verified" | "unverified" };

export const sealedFlag = (seal: SealKey) =>
  seal.key
    ? { sealed: seal.status === "verified" ? ("verified" as const) : ("unverified" as const) }
    : {};

/** The `sealed` argument of payAgent: the agent's key and this hire's reply key. */
export const sealedBooking = (seal: SealKey, replyKey: SealKeypair) =>
  seal.key ? { sealed: { agentKey: seal.key, replyKey } } : {};
