import { randomBytes } from "node:crypto";
import { signOffer } from "@app/records";
import { checkForm, type Offer, parseUsdc } from "@app/shared";
import { formatEther, formatUnits, type Hex, isAddress, type LocalAccount, parseEther } from "viem";
import type { JsonStore } from "../store";
import type { SwapChain } from "./chain";
import { SWAP_FORM, type SwapConfig } from "./config";
import type { SwapQuote } from "./types";
import { OUT_TOKENS, SEPOLIA } from "./uniswap";

const QUOTE_SECONDS = 300; // a swap's price moves: a short quote, and a floor under it
/** Gas it keeps back for one swap: well over what Uniswap estimates, at twice the gas price. */
export const SWAP_GAS = BigInt(350_000);
export const gasBudget = (gasPrice: bigint) => SWAP_GAS * gasPrice * BigInt(2);

const NOT_RECIPIENTS = (
  [SEPOLIA.swapRouter02, SEPOLIA.weth9, SEPOLIA.quoterV2, SEPOLIA.factory] as string[]
)
  .concat(Object.values(OUT_TOKENS).map((t) => t.address))
  .map((a) => a.toLowerCase());

export type MadeQuote =
  | { ok: true; quote: SwapQuote }
  | { ok: false; issues: string[] }
  | { ok: false; unavailable: string };

/**
 * Checks a filled form and offers the swap: the Uniswap price now, the floor under it, and the
 * agent's fee, signed with its key. Free; the fee is only paid to book. A swap it could never do
 * (a bad address, too much, no pool) is refused here, and so is one its own wallet can't fund
 * (the swap plus gas): no offer rather than a fee taken for nothing.
 */
export async function makeSwapQuote(
  d: {
    agent: LocalAccount;
    quotes: JsonStore<SwapQuote>;
    chain: SwapChain;
    config: Pick<SwapConfig, "feeUsd" | "slippageBps">;
  },
  input: { task: string; query: Record<string, string | undefined> },
): Promise<MadeQuote> {
  const filled = checkForm(SWAP_FORM, input.query, { coerce: true });
  if (!filled.ok) return { ok: false, issues: filled.problems };
  const v = filled.values as {
    tokenIn?: string;
    tokenOut: string;
    amountIn: number;
    recipient: string;
  };
  if ((v.tokenIn ?? "ETH").toUpperCase() !== "ETH")
    return { ok: false, issues: ["tokenIn: it only sells ETH"] };
  const token = OUT_TOKENS[v.tokenOut.toUpperCase()];
  if (!token)
    return { ok: false, issues: [`tokenOut: one of ${Object.keys(OUT_TOKENS).join(", ")}`] };
  if (!isAddress(v.recipient, { strict: false }))
    return { ok: false, issues: ["recipient must be an Ethereum address (0x...)"] };
  const recipient = v.recipient.toLowerCase();
  if (
    // 0x0, and everything below 0x1000: SwapRouter02 reads address(1) as "the sender" (the agent
    // itself) and address(2) as "the router" (tokens left there are anyone's), and the rest are
    // precompiles. Also the agent itself and the contracts it trades with.
    BigInt(recipient) < BigInt(0x1000) ||
    recipient === d.agent.address.toLowerCase() ||
    NOT_RECIPIENTS.includes(recipient)
  )
    return {
      ok: false,
      issues: ["recipient can't be that address (a contract or the agent itself)"],
    };

  const amountIn = parseEther(v.amountIn.toFixed(8));
  const [priced, balance, gasPrice] = await Promise.all([
    d.chain.quote(token.address, amountIn).catch(() => null),
    d.chain.balance(),
    d.chain.gasPrice(),
  ]);
  if (!priced)
    return {
      ok: false,
      issues: [`no Uniswap pool has a price for ETH into ${token.symbol} right now`],
    };
  if (balance < amountIn + gasBudget(gasPrice))
    return {
      ok: false,
      unavailable:
        "The agent's Sepolia wallet is low on ETH for this swap. Try a smaller amount later.",
    };

  const minOut = (priced.amountOut * BigInt(10_000 - d.config.slippageBps)) / BigInt(10_000);
  const out = (n: bigint) =>
    Number(formatUnits(n, token.decimals))
      .toPrecision(6)
      .replace(/\.?0+$/, "");
  const stored: SwapQuote = {
    key: `0x${randomBytes(32).toString("hex")}` as Hex,
    task: input.task,
    tokenOut: token.symbol,
    amountIn: amountIn.toString(),
    poolFee: priced.fee,
    expectedOut: priced.amountOut.toString(),
    minOut: minOut.toString(),
    recipient: recipient as `0x${string}`,
    feeUnits: parseUsdc(d.config.feeUsd.replace("$", "")).toString(),
    expiresAtMs: Date.now() + QUOTE_SECONDS * 1000,
    summary: `Swap ${formatEther(amountIn)} ETH for about ${out(priced.amountOut)} ${token.symbol} on Uniswap (Sepolia), sent to ${recipient.slice(0, 6)}...${recipient.slice(-4)}`,
  };
  const sig = await signOffer(d.agent, toOffer(stored), input.task);
  const signed = { ...stored, sig };
  d.quotes.set(signed.key, signed);
  return { ok: true, quote: signed };
}

/** The quote as the market sees it: the swap, its price and floor, and where the tokens go. */
export function toOffer(q: SwapQuote): Offer {
  const t = OUT_TOKENS[q.tokenOut];
  const dec = t?.decimals ?? 18;
  const show = (n: string) =>
    Number(formatUnits(BigInt(n), dec))
      .toPrecision(6)
      .replace(/\.?0+$/, "");
  return {
    key: q.key,
    sig: q.sig,
    expiresAt: Math.floor(q.expiresAtMs / 1000),
    title: `Swap ${formatEther(BigInt(q.amountIn))} ETH to ${q.tokenOut}`,
    tag: "Real swap, Sepolia",
    subtitle: `Uniswap v3, ${q.poolFee / 10_000}% pool, sent to ${q.recipient.slice(0, 10)}...`,
    summary: q.summary,
    feeUnits: q.feeUnits,
    details: [
      `Uniswap quoted ${show(q.expectedOut)} ${q.tokenOut}`,
      `Floor ${show(q.minOut)} ${q.tokenOut}: below it, no swap and the fee is refunded`,
      `Sent to ${q.recipient}`,
      "From the agent's own ETH on Sepolia; you pay only the fee",
      "You get the transaction hash on sepolia.etherscan.io",
    ],
  };
}
