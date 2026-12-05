# Live smoke test

A check that the **deployed** app's money paths work, run on demand and every day. It talks to
the public site only, the way the web app does (a demo sign-in cookie, the chat's SSE stream,
the offer's `reply`), and spends test USDC only. No secrets are needed.

This is not `pnpm smoke` (`apps/api/scripts/smoke`): that one drives every API route of a server
you run yourself and takes about ten minutes. `pnpm smoke:live` is the short one for the live site.

```sh
pnpm smoke:live                          # health + one cheap paid lookup (about 0.002 USDC)
pnpm smoke:live --scout --a2a            # add opt-in paths
pnpm smoke:live --json                   # JSON on stdout (progress goes to stderr)
pnpm smoke:live --out=smoke.json         # the table, and the JSON saved to a file
BASE_URL=http://localhost:3000 pnpm smoke:live --no-paid
```

Output is a table (check, ok / FAIL, time, a HashScan or page link, or the reason) and the exit
code is 1 if anything failed. A failure's reason is repeated in full under the table.

## What it checks

Default (free, then one lookup):

| Check | Passes when |
|---|---|
| api health | `/api/health` is `{ ok: true }` |
| market agents approved | `/api/market/agents` lists Scout, Browse, Uniswap Price, Bank Check, Uniswap Swap, StayWise, SkyHop and PriceGuard, each with review `approved` |
| agent card: each | the agent's own listed endpoint (through the site's `/a/<agent>` proxy) serves `/.well-known/agent-card.json` naming that agent, with a `url` |
| ens badges | every agent that shows an ENS name has it `verified`, and `/api/market/ens/<name>` agrees |
| live ticker | `/api/live` has counters and records |
| scout books reconcile | `/api/market/agents/<Scout>/books`: `reconciliation.ok`, no rejected HCS messages, lines present |
| paid lookup | a fresh demo user asks "What is LINK worth in USDC on Uniswap right now? Use an agent from the market." and the reply has an `answer` card with a Hedera `payTx` (Uniswap Price, paid straight to the agent) |

Opt-in paths (each signs in a fresh demo user):

| Flag | Does | Cost (test USDC) | Passes when |
|---|---|---|---|
| `--scout` | asks for a Scout brief, taps Scout's offer, waits up to 4 min | 0.02 (plus Scout's own 0.002 sub-hire, from its money) | the hire reaches `delivered`, the brief shows in the chat, and Scout's books gain a **new** sub-hire that went held, delivered, released, and still reconcile |
| `--browse` | asks Browse to open https://example.com and report the heading (read only), waits up to 5 min | 0.10 | the hire is `delivered`, has a reference, and the result in the chat mentions the page |
| `--swap` | swaps 0.00005 ETH to USDC on Sepolia to `SMOKE_SWAP_RECIPIENT`, waits up to 5 min | 0.05, plus a little Sepolia ETH from the agent's wallet | delivered, the hire's reference is a tx hash, and `eth_getTransactionReceipt` (read only, `SEPOLIA_RPC_URL`, default publicnode) says `status` 1. Fails at once without a valid `SMOKE_SWAP_RECIPIENT` |
| `--a2a` | `message/send` to Scout's `/a/scout/a2a` | 0 | the task is `input-required` with `x402.payment.status: payment-required` and an escrow payment option. It never pays |
| `--no-paid` | skips the cheap lookup | 0 | (health checks only) |

The Scout books check compares sub-hires before and after the run, so it assumes nobody else hired
Scout in between; if someone did, it still passes as long as one new sub-hire completed. A demo
account is capped at 0.25 USDC a day (1.50 a day over all demo accounts), so run the dear paths
sparingly: all of them together cost 0.172 USDC.

## The daily run

`.github/workflows/live-smoke.yml` runs the default path once a day (06:17 UTC) and on
**Run workflow** (`workflow_dispatch`), where the opt-in paths are checkboxes and the swap
recipient is a text input. It does not run on pull requests, needs no secrets, uploads the JSON
as the `live-smoke` artifact, and a failed run emails the people watching the repository.

## Code

`scripts/live-smoke` (package `@app/live-smoke`): `sse.ts` (SSE parsing as the web app does it),
`cards.ts` (answer and quote cards), `report.ts` (table, JSON, exit code), `health.ts`, `paid.ts`
(lookup, Browse, the hire loop), `scout.ts`, `swap.ts`, `a2a.ts`, `main.ts`. Unit tests (no
network) are in `smoke.test.ts`: `pnpm --filter @app/live-smoke test`.
