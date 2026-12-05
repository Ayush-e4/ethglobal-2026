import {
  type Address,
  type Hex,
  hashTypedData,
  isAddressEqual,
  type LocalAccount,
  recoverTypedDataAddress,
} from "viem";
import { namehash } from "viem/ens";

/**
 * ENSIP-28 (name-owned accounts): a name lists the accounts it operates, and each account signs
 * its consent, an EIP-712 `Consent` bound to the name, the account's chain, the account and an
 * expiry (at most two years). A listed account without a valid proof is not presented as owned.
 */
export const CONSENT_TYPES = {
  Consent: [
    { name: "node", type: "bytes32" },
    { name: "accountChainId", type: "uint256" },
    { name: "account", type: "address" },
    { name: "expiresAt", type: "uint256" },
  ],
} as const;

const domain = (recordsChainId: number) =>
  ({ name: "ENS Name Owned Accounts", version: "1", chainId: recordsChainId }) as const;

export interface Consent {
  name: string; // the listing name
  recordsChainId: number; // the chain the name's records are on (Sepolia: 11155111)
  accountChainId: number; // the chain the account lives on
  account: Address;
  expiresAt: bigint; // unix seconds
}

const message = (c: Consent) => ({
  node: namehash(c.name),
  accountChainId: BigInt(c.accountChainId),
  account: c.account,
  expiresAt: c.expiresAt,
});

/** What an account's key signs. */
export const consentDigest = (c: Consent) =>
  hashTypedData({
    domain: domain(c.recordsChainId),
    types: CONSENT_TYPES,
    primaryType: "Consent",
    message: message(c),
  });

/** The account signs its own consent (an EOA: ECDSA). */
export async function signConsent(account: LocalAccount, c: Consent): Promise<Hex> {
  if (!isAddressEqual(account.address, c.account)) throw new Error("not this account's key");
  return account.signTypedData({
    domain: domain(c.recordsChainId),
    types: CONSENT_TYPES,
    primaryType: "Consent",
    message: message(c),
  });
}

/** Whether `signature` is this account's consent, still valid at `now` (unix seconds). */
export async function consentValid(
  c: Consent,
  signature: Hex,
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const MAX = 2n * 365n * 24n * 3600n;
  if (c.expiresAt === 0n || signature === "0x") return false;
  if (BigInt(now) >= c.expiresAt || c.expiresAt > BigInt(now) + MAX) return false;
  try {
    const signer = await recoverTypedDataAddress({
      domain: domain(c.recordsChainId),
      types: CONSENT_TYPES,
      primaryType: "Consent",
      message: message(c),
      signature,
    });
    return isAddressEqual(signer, c.account);
  } catch {
    return false;
  }
}
