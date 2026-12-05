import { formatEther, formatUnits } from "viem";
import type { Supplier } from "../jobs/types";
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
        r = { hash, status: "sent" };
        d.results.set(id, r);
      }
      if (r.status === "reverted") throw new Error(`the swap reverted: ${r.hash}`);
      if (r.status === "sent") {
        const got = await d.chain.receipt(r.hash, token.address, quote.recipient);
        r = {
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
    // A swap on a blockchain can't be undone: a buyer's report refunds the fee only.
    cancel: async () => undefined,
  };
}
