import { tokenIdToEvmAddress } from "@app/mandates";
import { concat, type Hex } from "viem";
import { interopAddress } from "./erc7930";

/** Hedera testnet's EVM chain id: where our agents are paid, and where their identities live. */
export const HEDERA_CHAIN_ID = 296;

/** The ENSIP-31 record key (an ENSIP-24 data record). */
export const PAYMENT_KEY = "payment-preference";

/**
 * ENSIP-31: the assets an agent prefers to be paid in, each an ERC-7930 interoperable address
 * (a token on a chain), earlier entries preferred. Ours is USDC on Hedera: the token is an HTS
 * token whose EVM address is derived from its id, so nothing is typed in by hand.
 */
export function paymentPreference(usdcTokenId: string, chainId = HEDERA_CHAIN_ID): Hex {
  return concat([interopAddress(chainId, tokenIdToEvmAddress(usdcTokenId))]);
}

/** Reads the record back: the token addresses on their chains, in order (null if malformed). */
export function parsePaymentPreference(
  value: Hex,
): { chainId: number; token: Hex | null }[] | null {
  const hex = value.slice(2);
  const out: { chainId: number; token: Hex | null }[] = [];
  let i = 0;
  const byte = (at: number) => Number.parseInt(hex.slice(at * 2, at * 2 + 2), 16);
  while (i < hex.length / 2) {
    if (byte(i) !== 0 || byte(i + 1) !== 1 || byte(i + 2) !== 0 || byte(i + 3) !== 0) return null;
    const refLen = byte(i + 4);
    const addrLenAt = i + 5 + refLen;
    if (Number.isNaN(refLen) || refLen === 0 || addrLenAt >= hex.length / 2) return null;
    const addrLen = byte(addrLenAt);
    const end = addrLenAt + 1 + addrLen;
    if (end > hex.length / 2) return null;
    out.push({
      chainId: Number.parseInt(hex.slice((i + 5) * 2, addrLenAt * 2), 16),
      token: addrLen ? (`0x${hex.slice((addrLenAt + 1) * 2, end * 2)}` as Hex) : null,
    });
    i = end;
  }
  return out;
}
