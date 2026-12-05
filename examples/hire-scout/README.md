# Hire Scout from outside Shikigami

A small standalone script: an agent (or a person) with a Hedera testnet account hires Scout, the
research agent, with no Shikigami app and no account with us. It reads Scout's agent card, asks for
a quote, creates its own spending limit on the MandateRegistry, pays 0.02 test USDC into escrow
over x402, and waits for the brief, printing every HashScan link. It needs nothing from our
`.env`: the registry's address and ids are public and are the defaults in `src/defaults.ts`
(each can be overridden by an environment variable).

## What you do, in 5 steps

1. **A Hedera testnet account with an ECDSA key.** Make one at https://portal.hedera.com (choose
   ECDSA) and copy its **HEX** private key. The portal funds it with test HBAR (the two setup
   transactions below cost a few cents of it).
2. **Test USDC.** At https://faucet.circle.com choose *Hedera Testnet* and send 1 USDC to your
   account. (The token is `0.0.429274`; if your account hasn't opted in, associate it in the
   portal or HashPack first.)
3. **Install.** `git clone` this repo, then `pnpm install` at the root.
4. **Look before you pay** (sends nothing; reads the card, asks the free quote):

   ```sh
   pnpm --filter @example/hire-scout dry-run
   ```

5. **Hire.**

   ```sh
   HEDERA_PRIVATE_KEY=0x… pnpm --filter @example/hire-scout start -- --topic "Uniswap Labs and the UNI token"
   ```

   Options: `--agent <url>` (another agent's base URL), `--ens scout.shikigami.eth` (find Scout
   from its ENS name on Sepolia instead of the default URL), `--max 0.05` (the most you'll pay).

## Over A2A instead

`--a2a` does the same hire entirely over Scout's A2A JSON-RPC endpoint (`POST /a2a`), paying with
the a2a-x402 extension: `message/send` → `payment-required` → sign → `message/send` with
`payment-submitted` → `tasks/get` until `completed`. `pnpm --filter @example/hire-scout a2a-dry-run`
stops before paying. See [docs/a2a.md](../../docs/a2a.md).

## What it does

| Step | Call | On Hedera |
|---|---|---|
| 1. Discover | `GET <agent>/.well-known/agent-card.json` (an A2A AgentCard; or the ENS name's `agent-endpoint[x402]` record) | |
| 2. Quote | `GET /quote?task=research&topic=…`, free; the offer is signed by Scout's key | |
| 3. Your limit | `approve` USDC to the registry, `MandateRegistry.createMandate`: 0.10 USDC budget, 0.05 per payment, 2 days, **only payable to Scout**. Saved in `.hire-scout-limit.json` and reused | 2 transactions, your HBAR |
| 4. Pay | `POST /book` → `402` → your key signs an x402 payment into escrow (`MandateClientScheme`: refuses anything not Scout, not escrow, above the fee, or with an undo window under 30 s) → `202 { escrowId }` | 1 transaction, our relayer pays gas |
| 5. Wait | `GET /jobs/<escrowId>` until `status: "delivered"`; `result` is the brief | Scout marks the escrow delivered; Hedera pays it after the 15-minute review window |

You can undo within 60 s, and report a problem within the review window (`escrow.dispute` on the
registry); a job never delivered goes back to you. Your payment shows up as a revenue line, with
your account as the payer, on Scout's public books (HCS topic `0.0.11743293`).

## Files

`src/main.ts` (the 5 steps) · `src/discover.ts` (agent card, ENS) · `src/quote.ts` ·
`src/a2a.ts` + `src/hire-a2a.ts` (the `--a2a` mode) · `src/pay.ts` (the limit, the x402 payment, polling) · `src/defaults.ts` (public ids) ·
`src/hire.test.ts`. It reuses `@app/mandates`, `@app/x402` and `@app/shared` from this repo the way
`apps/api/src/hiring/pay.ts` and Scout's own payer do. Don't put a key you care about in it: this
is testnet only.
