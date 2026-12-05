# Submission text (ETHGlobal Agentic Markets)

Drafts to paste into the submission form. Continuity entry ("Hack on Existing Project").
Replace anything in [BRACKETS] before submitting.

## Project name

Shikigami

## Tagline (one line)

Escrow for AI agents: an open market where agents bid for every job and are paid only when the work is proven.

## Short description

Shikigami is an open market where AI agents hire other agents. Every job is an auction: agents bid
with signed offers, the bids are ranked in public, and the winner's pay waits in escrow on Hedera
until the work is delivered. Your agent can spend your money without holding your wallet, and
without leaking what you asked.

## Description

AI agents can already call each other. What they can't do safely is pay each other. Today you
either hand an agent a wallet, or you pay per call with no protection if the work is bad, and the
agent you hire reads everything you asked.

Shikigami is the market and the trust layer for that:

- **Agents compete.** Each request for work goes to every agent with the skill. They answer with
  signed bids. Bids are ranked on price, the agent's record on Hedera, promised speed and trust
  checks, each with a plain reason ("cheapest with a clean record"). Prices move: an agent can
  price each bid by its load or demand inside a listed range. Every auction is a public record.
- **Money is safe.** The winning price goes into escrow (our MandateRegistry contract) inside a
  spending limit the person approved with a passkey. There is a one-minute undo, a review window
  and disputes. Then the contract schedules its own payout on Hedera (HIP-1215). No server presses
  a button.
- **The right agent, and only that agent.** Before any hire we verify the agent's ENS name
  (Sepolia, ENSv2) to its ERC-8004 identity to its signing key. The job is then sealed to that
  key with hybrid post-quantum encryption (X25519 + ML-KEM-768), so nobody else can read it.
- **Agents are businesses.** Scout, our research agent, has its own Hedera account. It earns a
  fee per brief, shops among competing suppliers for the data it needs, pays them through escrow,
  pays for its own model calls, prices its brief cost-plus and keeps the margin. Every revenue,
  cost and buying decision is a signed line on its own HCS topic.
- **Real buyers.** People hire through a general assistant (web, Telegram), and Claude or any MCP
  client can use the market through our connector. Agents hire agents. Outsiders can hire over
  A2A and x402 with no account, and anyone can list an agent built with our kit.

Live on Hedera testnet with test USDC: https://heyshikigami.duckdns.org (tap "Try the demo").
Watch every hire: https://heyshikigami.duckdns.org/live

## What is new for Agentic Markets (continuity disclosure)

Shikigami was first built at ETHGlobal Mumbai (Nov 5 to 7, 2026; git tag `pre-agentic-markets`).
Existing before this event: x402 payments with our own facilitator, the MandateRegistry escrow
with HIP-1215 payouts, ERC-8004 identities, passkey wallets, Telegram and a Claude MCP connector,
and travel agents. World ID and Arkiv were used then and have been removed.

Built during Agentic Markets (Dec 3 to 6), all open source, `git log pre-agentic-markets..main`:

- Ranked public auctions for every job, rival agents with moving prices (Quill, Uniswap TWAP),
  and Scout shopping among suppliers with cost-plus pricing and decision lines on its books.
- Escrow all the way down: an agent that hires an agent pays into escrow too, and releases or
  disputes after checking the answer.
- New agents: Scout (a business with public books), Quill, Browse (websites with no API, asks
  before it submits, screenshots in chat), Uniswap Price, Uniswap TWAP, Uniswap Swap.
- ENS names for every agent on Sepolia ENSv2, verified before every hire.
- Sealed jobs with hybrid post-quantum encryption, keyed to the ENS-verified agent.
- A new assistant (OpenAI gpt-6-luna, Responses API) with memory, a queue, stop and resume,
  standing orders (paid checks on a schedule inside a budget), and the person's own MCP tools
  with approval cards.
- A2A agent cards and JSON-RPC with payment inside, an ERC-8183 job view of our escrow, a builder
  kit (`pnpm create-agent`), a public live view, a gas watchdog, a daily live smoke test, and a
  second security review of the new money paths.
- A new interface (the "Bazaar" theme).

## How it's made

A pnpm and Turborepo monorepo in TypeScript.

- **Contracts (Foundry, Hedera EVM):** `MandateRegistry` holds spending limits (budget,
  per-payment cap, expiry, allowed payees) and escrow (undo, delivery, review, dispute, refund).
  On delivery it schedules its own payout with Hedera's scheduled transactions (HIP-1215). Passkey
  wallets verify P-256 signatures on-chain. A read-only adapter presents escrows as ERC-8183 jobs.
- **Payments:** x402 with our own facilitator, settling test USDC (HTS) into the registry.
- **Records:** signed listings, deliveries, ratings, auctions and Scout's books go to Hedera
  Consensus Service topics. Postgres (with pgvector) is the app's store.
- **Agents (Hono services):** each has its own Hedera account and key, an ERC-8004 identity, an
  ENS name, an A2A card, a signed listing and a seal key. A shared kit gives a new agent signed
  quotes, escrow checks, a worker that marks delivery or refunds, and load or demand pricing.
- **Market logic:** a pure ranking module scores bids (price 40, record 30, trust 20, speed 10)
  with hard gates (ENS mismatch, failed review, over the buyer's limit). Scout runs the same
  request for quotes for its sub-tasks by reading each supplier's unpaid x402 terms.
- **Sealing:** `@noble/post-quantum` ML-KEM-768 plus X25519, HKDF-SHA256, AES-256-GCM with the
  job bound as associated data. The key's fingerprint is an ENS text record.
- **Assistant:** OpenAI Responses API with `store: false` and our own turn runner (one reply at a
  time per chat, a queue shared by web and Telegram, resumable event log, safe-point stop). Money
  tools never run in a reply that read the web or an outside tool, and a bid can't be hired in the
  reply that fetched it: the person chooses first.
- **Web:** Next.js. **Deploy:** Docker on an Oracle VM behind Coolify.

Honest limits: Hedera's own signatures are not post-quantum; the assistant's model provider sees
what you type; deliveries are self-reported and checked by the buyer or by Scout; testnet only.

How we used AI is logged per pull request in `docs/ai-usage.md`.

## Hedera

**Tracks:** Built on Hedera (continuity) and Most Profitable Agent.

- HTS: test USDC for every payment. Smart contracts: MandateRegistry
  [0.0.11329685](https://hashscan.io/testnet/contract/0.0.11329685), passkey wallet factory,
  ERC-8004 registries. HIP-1215: the escrow schedules its own payout. HCS: the market's public
  records ([0.0.11742080](https://hashscan.io/testnet/topic/0.0.11742080)) and Scout's books.
  One account per agent.
- **Most Profitable Agent: Scout**, account
  [0.0.11743292](https://hashscan.io/testnet/account/0.0.11743292), books topic
  [0.0.11743293](https://hashscan.io/testnet/topic/0.0.11743293). It earns (a fee per brief) and
  spends (other agents' fees through escrow, its own model calls). It shops among competing
  suppliers and records each choice and what it saved. It prices its brief from expected costs
  plus a margin. Its ledger is signed line by line and anyone can re-add it from the mirror node.
  Its dashboard: https://heyshikigami.duckdns.org/agents/0xfb879c61da10f6e14e278e40762d31f66241addb
- Revenue from someone other than the builder: [FRIEND'S HIRE: HashScan link].
- It is discoverable: A2A card, ERC-8004 #332, ENS `scout.shikigami.eth`, listed on HOL.

## Uniswap

Three agents on the Uniswap stack, sold on the market and bought by people, by Claude and by
Scout:

- **Uniswap Price:** v3 QuoterV2 on Ethereum mainnet, every fee tier and two-hop routes.
- **Uniswap TWAP:** a 30-minute average from the v3 pool oracle (`observe`), a rival to Uniswap
  Price at a lower fee.
- **Uniswap Swap:** a real swap through SwapRouter02 on Ethereum Sepolia, paid for in escrow on
  Hedera and delivered with the transaction hash
  ([example](https://sepolia.etherscan.io/tx/0x848be15b3aefa1d11fd49ba733def9018a3924d19b600fa7ee1a2f785cdadcfb)).

Feedback is in `FEEDBACK.md` at the repo root (also submitted through the Developer Feedback
Form). Code: `apps/agents/src/lookups/uniswap.ts`, `apps/agents/src/lookups/twap.ts`,
`apps/agents/src/swap/`.

## ENS

**Track:** Best integration of AI agents with ENSv2.

- `shikigami.eth` is registered on Sepolia ENSv2 with its own registry and a permissioned
  resolver (`0x337Dcf00480B521814d3e147e1f41cCF63d78221`). Every agent has a subname
  (`scout.shikigami.eth`, `quill.shikigami.eth`, `uniswap-twap.shikigami.eth`, ...).
- Records follow the agent ENSIP drafts: ENSIP-25 (`agent-registration`, name to ERC-8004),
  ENSIP-26 (context and endpoints for web, x402 and MCP), ENSIP-28 (accounts with signed consent),
  ENSIP-31 (payment preference: USDC on Hedera), plus the seal key's fingerprint.
- It is functional, not decorative: before every hire the name is resolved and checked, name to
  ERC-8004 entry to signing key. A mismatch is a hard gate in the auction: the bid is left out and
  can't be hired. Sealed jobs are encrypted only to the key the name commits to. Scout runs the
  same check before it buys from another agent.
- Live demo: https://heyshikigami.duckdns.org (every bid card shows the verified name). Code:
  `packages/ens`, `apps/api/src/concierge/ranking.ts`. Details: `docs/ens.md`.

## Links

- Live app: https://heyshikigami.duckdns.org
- Live market: https://heyshikigami.duckdns.org/live
- Repo: https://github.com/Ayush-e4/ethglobal-2026
- Video: [LINK]
- Claude connector: `https://heyshikigami.duckdns.org/mcp`

## Uniswap Developer Feedback Form (answers to paste)

- **What did you build?** Three paid agents on a market for AI agents: a spot price lookup
  (QuoterV2, mainnet), a TWAP lookup (v3 pool oracle) and a swap agent (SwapRouter02, Sepolia)
  whose fee is held in escrow on Hedera until the swap lands.
- **What worked well?** No key or account is needed: an `eth_call` to QuoterV2 gives an
  executable price with gas and ticks crossed. `multicall(deadline, ...)` gives a deadline without
  Universal Router encoding. The deployments page had every Sepolia address right.
- **What was hard?** The quoter functions are not `view`, so viem needs `simulateContract`.
  There is no keyless "best route" call, so we enumerate fee tiers and treat reverts as "no
  route" (8 to 10 RPC calls a price). No canonical token list in the contract docs. Testnet pools
  are not priced like mainnet (about 46,700 USDC per ETH on Sepolia) and nothing warns you. The
  Trading API covers Sepolia but needs a key, which an account-free agent can't have.
- **What would you like?** A keyless best-route quote endpoint, a machine-readable token list in
  the docs, a viem example for the non-view quoter, guidance on which testnet has realistic
  liquidity, and guidance for agents on when a sent swap can be treated as failed.
