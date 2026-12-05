import {
  type Address,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  type Hex,
  pad,
} from "viem";

/** `accounts[<chain>]`: the listed addresses, each a 32-byte word. */
export const accountsKey = (chainId: number) => `accounts[${chainId}]`;
/** `accounts[<chain>][<account>]`: that account's proof (account in lowercase hex). */
export const proofKey = (chainId: number, account: Address) =>
  `accounts[${chainId}][${account.toLowerCase()}]`;
/** The optional index of which chains have a listing. */
export const ACCOUNTS_CHAINS_KEY = "accounts-chains";

export const encodeAccounts = (accounts: Address[]): Hex =>
  `0x${accounts.map((a) => pad(a).slice(2)).join("")}`;

export function decodeAccounts(value: Hex): Address[] | null {
  const hex = value.slice(2);
  if (hex.length === 0 || hex.length % 64 !== 0) return null;
  const out: Address[] = [];
  for (let i = 0; i < hex.length; i += 64) out.push(getAddress(`0x${hex.slice(i + 24, i + 64)}`));
  return out;
}

export const encodeChains = (chainIds: number[]): Hex =>
  `0x${chainIds.map((c) => c.toString(16).padStart(64, "0")).join("")}`;

export const encodeProof = (expiresAt: bigint, signature: Hex): Hex =>
  encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);

export function decodeProof(value: Hex): { expiresAt: bigint; signature: Hex } | null {
  try {
    const [expiresAt, signature] = decodeAbiParameters(
      [{ type: "uint256" }, { type: "bytes" }],
      value,
    );
    return { expiresAt, signature };
  } catch {
    return null;
  }
}
