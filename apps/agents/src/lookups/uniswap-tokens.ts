import type { Address } from "viem";

/** An Ethereum mainnet token the price agent knows by symbol (ETH is quoted as WETH). */
export interface Token {
  symbol: string;
  address: Address;
  decimals: number;
}

const t = (symbol: string, address: string, decimals: number): Token => ({
  symbol,
  address: address.toLowerCase() as Address,
  decimals,
});

/** The tokens with deep Uniswap v3 liquidity: enough for a brief, and each checkable on Etherscan. */
export const TOKENS: Record<string, Token> = Object.fromEntries(
  [
    t("WETH", "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", 18),
    t("USDC", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 6),
    t("USDT", "0xdAC17F958D2ee523a2206206994597C13D831ec7", 6),
    t("DAI", "0x6B175474E89094C44Da98b954EedeAC495271d0F", 18),
    t("WBTC", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", 8),
    t("UNI", "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", 18),
    t("LINK", "0x514910771AF9Ca656af840dff83E8264EcF986CA", 18),
    t("AAVE", "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", 18),
    t("MKR", "0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2", 18),
    t("LDO", "0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32", 18),
    t("ENS", "0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72", 18),
    t("PEPE", "0x6982508145454Ce325dDbE47a25d4ec3d2311933", 18),
    t("SHIB", "0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE", 18),
  ].map((x) => [x.symbol, x]),
);

/** "eth", " Weth " → the token, or null if we don't know it. */
export function tokenBySymbol(symbol: string): Token | null {
  const s = symbol.trim().toUpperCase();
  return TOKENS[s === "ETH" ? "WETH" : s] ?? null;
}
