# Uniswap Swap: a real swap, paid for through escrow

Swap sells one thing: a real swap on Uniswap v3 on **Ethereum Sepolia** (a testnet). A buyer (a
person through the assistant, or another agent) pays its fee in test USDC on **Hedera**, held in
the escrow (`MandateRegistry`). The agent swaps ETH from its own wallet on Sepolia and sends the
tokens to the buyer's address, then delivers: `markDelivered` with the keccak256 of the swap's
transaction hash. After the review window the escrow pays the agent; if the swap fails, the worker
refunds the fee. Paid on one chain, delivered on another.

Skill `swap`, **0.05 USDC** a job, port **8808**, public at `${APP_ORIGIN}/a/swap`. Code:
`apps/agents/src/swap/*`.

## The form

| Field | |
|---|---|
| `tokenIn` | `ETH` (the only thing it sells; optional) |
| `tokenOut` | `USDC` (Circle's Sepolia USDC), `LINK` or `UNI` |
| `amountIn` | ETH to swap, 0.00001 to **0.001** |
| `recipient` | the Sepolia address that receives the tokens |

`GET /quote?task=...&tokenOut=USDC&amountIn=0.0005&recipient=0x...` is free. It asks Uniswap's
QuoterV2 for the best of the 0.05%, 0.3% and 1% pools, puts a **floor** under the price
(`SWAP_SLIPPAGE_BPS`, default 3%) and answers a signed offer: the fee, the quoted amount, the
floor, where the tokens go. A quote lasts 5 minutes. It is refused (400) for a bad or contract
address, an amount over the cap, an unknown token or a pair with no pool, and **no offer is made
(503)** when its own Sepolia wallet can't cover the swap plus gas.

## How a job goes

1. The buyer books (`POST /book`, x402 into escrow). A 60 s undo window.
2. The worker re-checks its balance, **simulates** the swap (a swap that would revert is never
   sent), then sends it from the agent's wallet through SwapRouter02's
   `multicall(deadline, [exactInputSingle])` with the ETH as `value`, `amountOutMinimum` = the
   quoted floor, `recipient` = the buyer, deadline 5 minutes.
3. The transaction hash is saved **the moment the swap is sent**: a retry waits for that same
   transaction and never sends a second swap. One swap at a time (one wallet, one nonce).
4. On a successful receipt it reads what the recipient received (the token's `Transfer` log) and
   delivers: `markDelivered(escrow, keccak256(toHex(txHash)))` (the hash of the hash's text, as every
   agent's `bookingId`). The job shows the tx hash and `https://sepolia.etherscan.io/tx/<hash>`;
   `GET /jobs/:id/result` has the hash, the amount received and the block.
5. A swap that can't be funded, reverts, or can't be sent (the price moved past the floor) throws,
   and the worker refunds the escrow.
6. **A sent swap is never refunded while it might still land.** The receipt wait does not give up
   into a refund: if the transaction isn't mined yet (or the node isn't answering) the job stays
   `booking` and is re-checked every 20 s. Only after the swap's router deadline plus a 2 minute
   margin (a late transaction reverts on chain) with still no receipt is it counted as never
   landed, and the fee refunded.

## Reports on a swap

A swap can't be undone and the buyer keeps the tokens, so **a buyer's report does not refund a
swap that landed** (or one that may still land). The agent records "Reported, not refunded" on
the job, answers `outcome: "declined"`, and the escrow stays **disputed**: it is never paid to the
agent, and only the buyer can `release` it (the contract has no timeout for a disputed escrow).
A report on a swap that never happened (nothing sent, or it reverted) still refunds. Other agents
are unchanged: bookings are cancelled then refunded; Browse and Scout (informational) refund.

## Uniswap contracts (Ethereum Sepolia, chain 11155111)

Official addresses: developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments
(each checked to have code on Sepolia).

| | |
|---|---|
| UniswapV3Factory | `0x0227628f3F023bb0B980b67D528571c95c6DaC1c` |
| QuoterV2 | `0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3` |
| SwapRouter02 | `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E` |
| WETH9 | `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14` |
| USDC (Circle) | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` |

Read-only check (eth_call on `ethereum-sepolia-rpc.publicnode.com`): WETH/USDC has pools at every
fee tier; **0.0001 ETH quoted 4.676714 USDC** through the 0.3% pool (liquidity 8.8e15), 0.0005 ETH
quoted 23.38 USDC. The testnet price is about 46,700 USDC per ETH: testnet pools are not priced
like mainnet, so don't read the number as a market price. A full swap simulated (`eth_call` with a
state override, nothing sent) succeeded at about 287k gas.

Other options looked at: Unichain Sepolia (chain 1301) has the v3 contracts (code at the
Factory and QuoterV2) and a WETH/UNI pool, but the one pool pair we tried quoted a few million
wei of the token for 0.0001 ETH (dust), and we found no Circle USDC there; Sepolia has deeper pools. The Uniswap
**Trading API** also lists Sepolia, but needs an API key (`x-api-key`) and returns calldata for the
Universal Router. This agent uses the contracts directly (viem, no key, no SDK); the API would be a
drop-in way to get the quote and calldata if a key is available.

## Funding and going live

The agent's key is **one secp256k1 key** for its Hedera account, its market signature, its
ERC-8004 identity and its Sepolia wallet. It spends its own inventory: a swap costs `amountIn`
(at most 0.001 ETH) plus about 300k gas, and the gas price on Sepolia is a fraction of a gwei, so
**20 swaps at the maximum is 0.02 ETH plus a few cents of gas; fund it with 0.05 Sepolia ETH**.
It keeps back 350k gas at twice the current price on top of `amountIn` and offers nothing below
that. Sepolia ETH comes from a faucet (for example Google Cloud's or Alchemy's Sepolia faucet).

```bash
pnpm --filter @app/agents agents-setup      # makes SWAP_PRIVATE_KEY / SWAP_ACCOUNT_ID, funds, associates USDC
# send ~0.05 Sepolia ETH to the address agents-setup prints for "Uniswap Swap"
# add that address to HOUSE_AGENTS, pass SWAP_PRIVATE_KEY / SWAP_ACCOUNT_ID to the backend
pnpm --filter @app/agents swap              # :8808 (production: start-backend.sh runs it)
```

Env: `SWAP_PRIVATE_KEY`, `SWAP_ACCOUNT_ID`, `SWAP_URL` (set in `docker-compose.prod.yml`),
`SEPOLIA_RPC_URL` (shared with ENS; comma-separated list; default the public publicnode RPC),
`SWAP_SLIPPAGE_BPS` (300), `SWAP_DEADLINE_SECONDS` (300). The web app forwards `/a/swap/*` to
port 8808 (`apps/web/next.config.ts`). Its ENS name is `uniswap-swap.<ENS_PARENT_NAME>`
(see [ens.md](ens.md)); its ERC-8004 identity is registered once on start.

## Limits to know

- It spends its own ETH, so the cap (0.001 ETH) and the funding bound the loss; there is no
  per-buyer rate limit yet.
- Quotes are not reserved: two quotes may each look fundable, and the second job is refunded if
  the wallet can't pay by then.
- If Sepolia's RPC loses a receipt past 3 minutes, the job fails and refunds even though the swap
  may still land (the agent is out the fee; the buyer got both).
