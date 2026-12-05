import type { Session } from "./http";
import { hireAndDeliver } from "./paid";
import { type Result, timed } from "./report";

export const SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export const validRecipient = (v: string | undefined): v is string => !!v && ADDRESS.test(v);

/** A Sepolia receipt's status through JSON-RPC (read only): 1 succeeded, 0 reverted, null not mined. */
export async function receiptStatus(rpc: string, hash: string): Promise<number | null> {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getTransactionReceipt",
      params: [hash],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await res.json()) as {
    result?: { status?: string } | null;
    error?: { message?: string };
  };
  if (j.error) throw new Error(`the RPC said: ${j.error.message}`);
  return j.result?.status ? Number.parseInt(j.result.status, 16) : null;
}

/** Swap path: 0.00005 ETH to USDC. Costs the 0.05 fee and a little Sepolia ETH from the agent. */
export async function swapPath(s: Session, recipient: string, rpc = SEPOLIA_RPC): Promise<Result> {
  return timed("swap: 0.00005 ETH to USDC on Sepolia (0.05 USDC)", async () => {
    await s.demo();
    let hash = "";
    await hireAndDeliver(s, {
      label: "Uniswap swap",
      agent: "Uniswap Swap",
      ask:
        `Swap 0.00005 ETH to USDC on Sepolia using the Uniswap Swap agent from the market. ` +
        `Send the USDC to ${recipient}.`,
      deliverMs: 300_000,
      verify: (h) => {
        if (!h.bookingRef || !TX_HASH.test(h.bookingRef))
          throw new Error(`the delivery carries no Sepolia tx hash (got "${h.bookingRef ?? ""}")`);
        hash = h.bookingRef;
      },
    });
    const status = await receiptStatus(rpc, hash);
    if (status !== 1) throw new Error(`Sepolia receipt status is ${status} for ${hash}`);
    return { link: `https://sepolia.etherscan.io/tx/${hash}`, note: "receipt status 1" };
  });
}
