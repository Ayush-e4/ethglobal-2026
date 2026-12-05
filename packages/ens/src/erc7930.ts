import { concat, type Hex, toHex } from "viem";

/**
 * ERC-7930 interoperable addresses (version 1, EVM chains): how ENSIP-25 names an agent
 * registry and ENSIP-31 names an asset. Layout: version (2 bytes, 0x0001) | chain type
 * (2 bytes, 0x0000 = EIP-155) | chain reference length (1) | chain reference (the chain id,
 * big-endian, no leading zeros) | address length (1) | address.
 */
export function interopAddress(chainId: number | bigint, address?: Hex): Hex {
  const id = BigInt(chainId);
  if (id <= 0n) throw new Error(`bad chain id ${chainId}`);
  let hex = id.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const ref = `0x${hex}` as Hex;
  const bytes = address ? (address.toLowerCase() as Hex) : "0x";
  const len = (bytes.length - 2) / 2;
  if (!Number.isInteger(len) || len > 255) throw new Error("bad address");
  return concat([
    "0x00010000",
    toHex(hex.length / 2, { size: 1 }),
    ref,
    toHex(len, { size: 1 }),
    bytes,
  ]);
}

/** An ENSIP-25 key: the claim that this ENS name is the entry `agentId` in this registry. */
export const registrationKey = (registry: Hex, agentId: bigint | number | string) =>
  `agent-registration[${registry}][${agentId}]`;
