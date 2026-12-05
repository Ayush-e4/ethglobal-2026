import { formatEther, formatUnits } from "viem";
import { StillPending, type Supplier } from "../jobs/types";
import type { JsonStore } from "../store";
import type { SwapChain } from "./chain";
import { gasBudget } from "./quotes";
import type { SwapQuote, SwapResult } from "./types";
import { OUT_TOKENS, SEPOLIA } from "./uniswap";

/**
 * Swap's supplier: "booking" is doing the swap on Ethereum Sepolia from the agent's own wallet,
 * with the tokens going straight to the buyer's address. The hash is kept the moment the swap is
 * sent, so a retry (a hiccup in the payout, a restart) waits for that transaction and never sends
 * a second swap. A swap that can't be funded, reverts or lands below the floor throws, and the
 * worker refunds the fee; one that landed is delivered with its transaction hash, which is what
 * the escrow's delivery commits to (a keccak256 of it).
 */
/** After the router deadline a late transaction reverts; this much more for clock and block lag. */
const DEADLINE_MARGIN_SECONDS = 120;

export function swapSupplier(d: {
  chain: SwapChain;
  results: JsonStore<SwapResult>;
  deadlineSeconds: number;
  now?: () => number; // unix seconds, for tests
}): Supplier<SwapQuote> {
  let turn: Promise<unknown> = Promise.resolve(); // one swap at a time: one wallet, one nonce
  const alone = <T>(f: () => Promise<T>): Promise<T> => {
    const next = turn.then(f, f);
    turn = next.catch(() => undefined);
    return next;
  };

  return {
    async book(quote, _guest, _ref, ctx) {
      const id = ctx?.escrowId;
      if (!id) throw new Error("no job id");
      const token = OUT_TOKENS[quote.tokenOut];
      if (!token) throw new Error(`unknown token ${quote.tokenOut}`);
      const amountIn = BigInt(quote.amountIn);

      let r = d.results.get(id);
      if (!r) {
        const hash = await alone(async () => {
          const [balance, gasPrice] = await Promise.all([d.chain.balance(), d.chain.gasPrice()]);
          if (balance < amountIn + gasBudget(gasPrice))
            throw new Error("the agent's Sepolia wallet has too little ETH for this swap");
          const now = d.now?.() ?? Math.floor(Date.now() / 1000);
          return d.chain.swap({
            tokenOut: token.address,
            fee: quote.poolFee,
            amountIn,
            minOut: BigInt(quote.minOut),
            recipient: quote.recipient,
            deadline: BigInt(now + d.deadlineSeconds),
          });
        }).catch((e) => {
          throw new Error(
            `the swap was not sent: ${e instanceof Error ? e.message : e}`.slice(0, 280),
          );
        });
        r = { hash, status: "sent", sentAt: d.now?.() ?? Math.floor(Date.now() / 1000) };
        d.results.set(id, r);
      }
      if (r.status === "reverted") throw new Error(`the swap reverted: ${r.hash}`);
      if (r.status === "sent") {
        const got = await d.chain.receipt(r.hash, token.address, quote.recipient);
        if (got.status === "pending") {
          // The transaction may still land. Only once its deadline (plus a margin) has passed can
          // it no longer deliver tokens, and only then may the fee go back.
          const now = d.now?.() ?? Math.floor(Date.now() / 1000);
          const sentAt = r.sentAt ?? now;
          if (r.sentAt === undefined) d.results.set(id, { ...r, sentAt });
          if (now < sentAt + d.deadlineSeconds + DEADLINE_MARGIN_SECONDS)
            throw new StillPending(`the swap ${r.hash} is not mined yet`);
          d.results.set(id, { ...r, status: "reverted", sentAt });
          throw new Error(`the swap ${r.hash} never landed before its deadline`);
        }
        r = {
          ...r,
          hash: r.hash,
          status: got.status,
          amountOut: got.amountOut.toString(),
          block: got.block.toString(),
        };
        d.results.set(id, r);
        if (got.status !== "success") throw new Error(`the swap reverted: ${r.hash}`);
      }
      const out = formatUnits(BigInt(r.amountOut ?? "0"), token.decimals);
      const said = `Swapped ${formatEther(amountIn)} ETH for ${out} ${token.symbol}, sent to ${quote.recipient}`;
      return {
        bookingId: r.hash, // the delivery on Hedera commits to a hash of this
        confirmation: said.slice(0, 280),
        reference: r.hash,
        result: `${said}. Transaction ${r.hash}: ${SEPOLIA.explorer}/tx/${r.hash}`,
      };
    },
    // A swap on a blockchain can't be undone, and the buyer keeps the tokens: once it landed (or
    // may still land), a report does NOT refund the fee. Only a swap that never happened does.
    cancel: async () => undefined,
    noRefundOnDispute(job) {
      const r = d.results.get(job.escrowId);
      if (!r || r.status === "reverted") return null;
      return r.status === "success"
        ? `the swap landed (${r.hash}) and can't be undone, so the fee stays in the disputed escrow`
        : `the swap ${r.hash} was sent and may still land, so the fee is not refunded`;
    },
  };
}
