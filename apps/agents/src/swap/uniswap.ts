import { type Address, parseAbi } from "viem";

/**
 * Uniswap v3 on Ethereum Sepolia (chain 11155111): the addresses from Uniswap's v3 deployments
 * page (developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments), each
 * checked to have code on Sepolia. Circle's Sepolia USDC is the one listed at
 * developers.circle.com/stablecoins/usdc-on-test-networks; LINK and UNI are the Sepolia tokens
 * with live WETH pools (read from the Factory, see docs/swap.md).
 */
export const SEPOLIA = {
  chainId: 11155111,
  explorer: "https://sepolia.etherscan.io",
  factory: "0x0227628f3F023bb0B980b67D528571c95c6DaC1c",
  quoterV2: "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3",
  swapRouter02: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
  weth9: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
} as const satisfies Record<string, string | number>;

export interface OutToken {
  symbol: string;
  address: Address;
  decimals: number;
}

/** What it can swap ETH into. Each has a WETH pool with liquidity on Sepolia. */
export const OUT_TOKENS: Record<string, OutToken> = {
  USDC: { symbol: "USDC", address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", decimals: 6 },
  LINK: { symbol: "LINK", address: "0x779877A7B0D9E8603169DdbD7836e478b4624789", decimals: 18 },
  UNI: { symbol: "UNI", address: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", decimals: 18 },
};

/** The pool fee tiers it asks the quoter about (the best one wins). */
export const FEE_TIERS = [500, 3000, 10000] as const;

export const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

/** SwapRouter02: exactInputSingle has no deadline, so it goes through multicall(deadline, data). */
export const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)",
]);
