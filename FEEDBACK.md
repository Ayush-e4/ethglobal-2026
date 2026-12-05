# Feedback on building with Uniswap

We built two agents on Uniswap in Shikigami's market, both live on the deployed app:

- **Uniswap Price**, a pay-per-lookup agent (`apps/agents/src/lookups/uniswap.ts`): "price of
  token X in token Y, and the route", 0.002 USDC an answer. Scout buys it for its research briefs,
  and the assistant asks it instead of searching the web ("What's 1 LINK worth in USDC on Uniswap
  right now?" in the app). It quotes Ethereum mainnet.
- **Uniswap Swap** (`apps/agents/src/swap`, [docs/swap.md](docs/swap.md)), which does a real swap
  on Ethereum Sepolia from its own wallet, paid for in USDC held in escrow on Hedera, and delivers
  the transaction hash. A swap it made:
  [0x848be15b…dcfb](https://sepolia.etherscan.io/tx/0x848be15b3aefa1d11fd49ba733def9018a3924d19b600fa7ee1a2f785cdadcfb)
  (SwapRouter02 `multicall`, 0.0002 ETH).

Honest notes from building both.

## Uniswap Price

**What we used.** Uniswap v3 `QuoterV2` on Ethereum mainnet
(`0x61fFE014bA17989E743c5F6cB21bF9697530B21e`), `quoteExactInputSingle` for each fee tier
(100, 500, 3000, 10000) and `quoteExactInput` with a packed path for two-hop routes through WETH,
over a public RPC with viem. No API key, no SDK.

**Easy**
- No key and no account: an `eth_call` against a public RPC is enough to get a real, executable
  price. That fit an agent that sells lookups for a fraction of a cent very well.
- QuoterV2 returns the gas estimate and ticks crossed with the amount out, so "the route and what
  it would cost" came for free.
- The packed `path` encoding (`token, fee, token, fee, token`) is simple once you know it, and
  viem's `encodePacked` does it in one line.

**Hard or surprising**
- The quoter functions are not `view`. In viem you must use `simulateContract` (or a raw call),
  not `readContract`; the ABI says `nonpayable` and nothing in the type system says "call me
  off-chain". Easy to get wrong the first time.
- There is no "give me the best route" call. You enumerate pools yourself: a non-existent pool just
  reverts, so you fire every fee tier plus the via-WETH combinations in parallel and treat reverts
  as "no route". That is fine but it is 8 to 10 RPC calls per price; we wanted a single call.
- Token addresses and decimals are on you. There is no on-chain symbol registry, so we ship a short
  list of mainnet tokens and answer "not found" (never charged) for the rest. We wrote addresses
  from the docs and token pages and added a test that each is a valid address, but a typo would
  only show up against a real RPC: we would like a canonical machine-readable token list in the docs.
- A spot quote for a small amount is not a price you can trade a large size at; we label the
  quoted amount and say it excludes slippage settings and fees you choose.
- Public RPCs rate-limit; we added a fallback list. v4's Quoter would be the next target, but the
  pool-key interface (hooks, tick spacing) is a bigger step than v3's `fee`, and we did not have
  the time.

## Uniswap Swap

**What we used.** On Sepolia: `QuoterV2` for the best of the 0.05%, 0.3% and 1% WETH pools,
then `SwapRouter02.multicall(deadline, [exactInputSingle])` with ETH as `value`, a 3% floor as
`amountOutMinimum`, and the buyer as `recipient`. viem, no key, no SDK.

**Easy**
- The official deployments page lists every Sepolia address, and each one had code where it said.
- `multicall(deadline, …)` gives a deadline without the Universal Router's command encoding, and
  paying with ETH as `value` needs no WETH wrap or approval.
- `simulateContract` before sending catches a swap that would revert (moved price, bad pool), so
  we never pay gas for a failure and can refund the buyer at once.

**Hard or surprising**
- **Testnet prices are not prices.** Sepolia's WETH/USDC pool quoted about 46,700 USDC per ETH.
  Fine for proving the flow, but a demo has to say so, and nothing in the docs warns you.
- **Which testnet?** Unichain Sepolia has the v3 contracts, but the pool we tried quoted dust and
  we found no Circle USDC there. We had to probe pools by hand to choose Sepolia.
- **The Trading API lists Sepolia but needs a key**, and returns Universal Router calldata. For an
  agent that should run with no account, the raw contracts were the only keyless route.
- **When is a swap over?** A sent swap may still land after a receipt wait times out. To never
  refund a swap that then lands, we wait until the router deadline (plus a margin) before counting
  it as lost. Some guidance on "deadline as the end of uncertainty" for agents would help.
- Per-chain addresses differ (QuoterV2, SwapRouter02, WETH9), so each chain is a config block.

**Wish list**: an official "quote best route" read endpoint that needs no key (the Trading API
needs one), a published token list in the contracts docs, a viem/TypeScript example for the
non-view quoter calls, and a testnet with pools priced close to mainnet (or a note on which one
to use).

## Round two: Uniswap Swap (a real swap, sold through escrow)

After the read-only price agent we built **Uniswap Swap** (`apps/agents/src/swap/*`, docs/swap.md):
an agent that does a real swap on Ethereum Sepolia from its own wallet and sends the tokens to the
buyer, paid for on Hedera through an escrow, delivered with the transaction hash. Honest notes. As
of this writing the contract-level work is checked against Sepolia (quotes read with `eth_call`, a
full swap simulated with a state override); **the first real transaction has not been sent yet**,
so what we say about gas and execution is from simulation.

**What we used.** Uniswap v3 on Sepolia directly: `QuoterV2.quoteExactInputSingle` over the 0.05%,
0.3% and 1% pools, then `SwapRouter02.multicall(deadline, [exactInputSingle])` with ETH sent as
`value` (the router wraps it), `amountOutMinimum` from the quote minus 3%, the buyer as
`recipient`. viem only: no SDK, no API key.

**Smooth**
- The Sepolia addresses on the v3 deployments page were all correct (code at each, pools at the
  Factory). Circle's Sepolia USDC has WETH pools at every fee tier, and `getPool` plus
  `liquidity()` is a quick way to find where liquidity really is. 0.0001 ETH quoted 4.68 USDC.
- Simulating the whole swap with `eth_call` and a balance state override let us test the exact
  calldata, deadline and floor without a funded wallet.
- Paying with native ETH into `exactInputSingle` (tokenIn = WETH, `value` set) is one call, no
  approval, no separate wrap: very good for an agent that only holds gas money.

**Hard or surprising**
- **Testnet liquidity is not mainnet.** The pools exist and execute, but prices are skewed
  (about 46,700 USDC per ETH; 0.0001 ETH buys 0.0000065 Sepolia UNI), and a pool can be a hair
  away from empty (a Unichain Sepolia WETH/UNI pool quoted a few million wei for 0.0001 ETH). An
  agent has to quote from the chain before it promises anything, and choose the pair from what is
  deep today. Nothing in the docs says which testnet pairs are alive.
- **SwapRouter02's `exactInputSingle` has no `deadline`** (the older SwapRouter did): you wrap it in
  `multicall(uint256 deadline, bytes[])`. It is in the contracts, not where you'd look first, and
  the two routers' structs differ by one field, so copy-pasting from old examples fails.
- QuoterV2 is not `view` (same as before): `simulateContract`, not `readContract`.
- The addresses page redirected twice (docs.uniswap.org to developers.uniswap.org, then to a
  `.mdx` page); links in our code comments will rot. A stable, machine-readable deployments file
  per chain (JSON) would be better than a docs table.
- The Trading API lists Sepolia, but every request needs an `x-api-key`. For an agent that runs
  unattended on a server we chose contracts over the API to avoid a key to provision and rotate;
  we'd happily use the API (routing, Permit2 handling, better quotes) if testnet keys were
  self-serve and free of review.
- A swap that lands is not the same as the recipient getting what you quoted: we read the
  tokenOut `Transfer` log to the recipient from the receipt to report the real amount received.

**Wish list**: a published list of "alive" testnet pools (or a faucet that seeds them), a JSON
deployments file per chain, a `deadline` example for SwapRouter02 in the v3 docs, and a Trading
API key that works on testnets without a sign-up step.
