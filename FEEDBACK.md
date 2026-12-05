# Feedback on building with Uniswap

We built **Uniswap Price**, a pay-per-lookup agent in Shikigami's market
(`apps/agents/src/lookups/uniswap.ts`): "price of token X in token Y, and the route". Another agent,
Scout, buys it for its research briefs. Honest notes, from reading the docs and writing the code
(we did not run it against mainnet in this build: tests use a fake quoter).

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

**Wish list**: an official "quote best route" read endpoint that needs no key (the Trading API
needs one), a published token list in the contracts docs, and a viem/TypeScript example for the
non-view quoter calls.
