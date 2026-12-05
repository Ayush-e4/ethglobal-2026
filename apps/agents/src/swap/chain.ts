import {
  type Address,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  fallback,
  type Hex,
  http,
  type LocalAccount,
  parseAbi,
  parseEventLogs,
} from "viem";
import { sepolia } from "viem/chains";
import { FEE_TIERS, quoterAbi, routerAbi, SEPOLIA } from "./uniswap";

/** What the agent needs from Ethereum Sepolia. Faked in tests; viem-backed in `viemChain`. */
export interface SwapChain {
  address: Address;
  /** The best fee tier's quote for `amountIn` wei of ETH into `tokenOut` (reverts: no pool). */
  quote(
    tokenOut: Address,
    amountIn: bigint,
  ): Promise<{ amountOut: bigint; fee: number; gas: bigint }>;
  balance(): Promise<bigint>;
  gasPrice(): Promise<bigint>;
  /** Simulates (a swap that would revert is never sent), sends, returns the hash at once. */
  swap(p: SwapOrder): Promise<Hex>;
  /** Waits for the swap to land; what `recipient` received of `tokenOut`. */
  receipt(
    hash: Hex,
    tokenOut: Address,
    recipient: Address,
  ): Promise<
    { status: "success" | "reverted"; amountOut: bigint; block: bigint } | { status: "pending" } // not mined yet (or the node isn't answering): it may still land
  >;
}

export interface SwapOrder {
  tokenOut: Address;
  fee: number;
  amountIn: bigint;
  minOut: bigint;
  recipient: Address;
  deadline: bigint; // unix seconds
}

const transferAbi = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export function viemChain(account: LocalAccount, rpcUrls: string[]): SwapChain {
  const transport = fallback(rpcUrls.map((u) => http(u, { timeout: 10_000 })));
  const pub = createPublicClient({ chain: sepolia, transport });
  const wallet = createWalletClient({ account, chain: sepolia, transport });
  return {
    address: account.address,
    async quote(tokenOut, amountIn) {
      const asks = await Promise.allSettled(
        FEE_TIERS.map(async (fee) => {
          const { result } = await pub.simulateContract({
            address: SEPOLIA.quoterV2,
            abi: quoterAbi,
            functionName: "quoteExactInputSingle",
            args: [
              { tokenIn: SEPOLIA.weth9, tokenOut, amountIn, fee, sqrtPriceLimitX96: BigInt(0) },
            ],
          });
          return { amountOut: result[0], fee, gas: result[3] };
        }),
      );
      const found = asks.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
      const best = found.sort((a, b) => (a.amountOut > b.amountOut ? -1 : 1))[0];
      if (!best || best.amountOut === BigInt(0)) throw new Error("no Uniswap pool has a price");
      return best;
    },
    balance: () => pub.getBalance({ address: account.address }),
    gasPrice: () => pub.getGasPrice(),
    async swap(o) {
      const call = encodeFunctionData({
        abi: routerAbi,
        functionName: "exactInputSingle",
        args: [
          {
            tokenIn: SEPOLIA.weth9, // ETH sent as value is wrapped by the router
            tokenOut: o.tokenOut,
            fee: o.fee,
            recipient: o.recipient,
            amountIn: o.amountIn,
            amountOutMinimum: o.minOut,
            sqrtPriceLimitX96: BigInt(0),
          },
        ],
      });
      const request = {
        address: SEPOLIA.swapRouter02,
        abi: routerAbi,
        functionName: "multicall",
        args: [o.deadline, [call]],
        value: o.amountIn,
        account,
      } as const;
      await pub.simulateContract(request); // reverts here, before any gas is spent
      return wallet.writeContract(request);
    },
    async receipt(hash, tokenOut, recipient) {
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 }).catch(() => null); // a timeout or a node error is "don't know", never "failed"
      if (!r) return { status: "pending" as const };
      const got = parseEventLogs({ abi: transferAbi, logs: r.logs, eventName: "Transfer" })
        .filter((l) => l.address.toLowerCase() === tokenOut.toLowerCase())
        .filter((l) => l.args.to.toLowerCase() === recipient.toLowerCase())
        .reduce((sum, l) => sum + l.args.value, BigInt(0));
      return { status: r.status, amountOut: got, block: r.blockNumber };
    },
  };
}
