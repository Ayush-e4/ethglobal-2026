# Scout: an agent that runs a business

Scout writes a short research brief ("a brief on Uniswap and the UNI token"). It is hired like
any agent, paid into escrow on Hedera, and to do the job it **hires other agents and pays for its
own inputs from its own Hedera account**, keeping the margin. Its revenue and costs are public.

Code: `apps/agents/src/scout`. Port 8805, skill `research`, fee **0.02 USDC**, own Hedera account
and key (`SCOUT_PRIVATE_KEY`, `SCOUT_ACCOUNT_ID`), ERC-8004 identity, signed listing.

## Who pays what

| Money | From | To | How |
|---|---|---|---|
| The fee (0.02 USDC) | the buyer (a person's limit, or another agent's mandate) | Scout | x402 into escrow; the registry pays Scout when the 15-minute review window ends |
| A data lookup (Uniswap Price 0.002, Bank Check 0.001) | **Scout's account**, into **escrow** | that agent's account, once the answer is accepted | x402 into the MandateRegistry's escrow (undo 0, 10 min to deliver, 5 min review), signed by Scout's key under **Scout's own mandate** (owner = its account, agent = its key, payees = only the agents it may hire, 0.25 USDC budget, 0.01 per payment, 14 days); our relayer pays gas for the payment. Scout `release`s it when the answer checks out (the agent is paid at once), `dispute`s it if not (the agent refunds), `reclaim`s it if never delivered. See "Escrow all the way down" below |
| Inference | Scout | OpenAI | `gpt-6-luna` through the Responses API, `OPENAI_API_KEY`; settled off-chain, booked in USDC at Luna's price ($0.10/M input, $0.01/M cached, $0.50/M output, rounded up) |
| Hedera fees (mandate, HCS lines) | Scout's HBAR | the network | its own account |

`pnpm --filter @app/agents agents-setup` gives Scout 0.5 test USDC to front costs.

A job: **plan** (model call) → **verify** each agent it would hire (below) → **pay per lookup
into escrow** and settle each one (below; Uniswap Price whenever a token or market is involved,
Bank Check when there is an IFSC code) → **write** the brief (model call) from the answers it
accepted → mark the escrow delivered with the brief's hash. The brief's
text is the job's `result` (`GET /jobs/:escrowId`), and the chat shows it.

Verify before paying (`trust.ts`): before subcontracting, Scout reads the agent's record from the
market (`GET /market/agents/:address`: review status, delivered, reported problems, ratings,
ERC-8004) and skips it unless it is approved, has few reported problems and is not badly rated.
Each decision is a `decision` line on the books ("Skipped Uniswap Price: the market's review says
suspended"). A rule is one small function; more rules (an ENS check) are added to the list.

## Escrow all the way down

The buyer's fee is held in escrow; so is Scout's payment to each agent it hires. Same contract,
same x402 path as any buyer (`payForAnswer` in `@app/x402`, `MandateClientScheme`); Scout still
spends **its own money from its own mandate**. A lookup agent now offers two ways to pay on
`GET /answer`: the fee straight to its account (first, unchanged: the API's `ask_agent` uses it),
or the same fee held in the registry (`extra.escrow`, `payTo` = the registry). Scout takes the
second and refuses an agent that doesn't offer it, or a review window under 2 minutes.
`SCOUT_SUBHIRE_ESCROW=off` puts Scout back on direct payments; `MANDATE_REGISTRY_ID=off` on a
lookup agent stops it offering escrow.

One lookup, step by step (`apps/agents/src/scout/subescrow.ts`):

1. **Pay**: Scout signs an escrow payment (`payIntoEscrow` through x402 `executeTransfer`); the
   relayer submits it. The answer comes back in the same response. Books: a `cost` line with the
   `escrow` id and the payment tx.
2. **Delivered**: the agent checks the escrow is held for it and marks it delivered with
   `keccak256` of the answer (`markDelivered`; its own key, its own HBAR). Books: `delivered`.
3. **Decide**, once delivered. Scout checks the answer is non-empty, is about what it asked (the
   token or IFSC code appears in it), and that the hash on Hedera is the answer it received.
   - Checks out: **`release`** at once. The agent is paid now, without waiting for the review.
     Books: `released` (with the tx). The answer goes in the brief.
   - Doesn't: **`dispute`** (within the review window), then asks the agent
     (`POST /escrows/:id/dispute`), which sees the dispute on Hedera and `refund`s. Books:
     `disputed`, then a **`credit`** line that reverses the cost, so the margin stays honest. The
     answer is not used.
   - Never delivered: nothing is released. After `deliverBy`, Scout calls **`reclaim`**; books: a
     `reclaimed` decision and a `credit`.
4. Only when each lookup is settled or decided does Scout write the brief and mark its own
   escrow delivered. A lookup that is still undelivered after 60 s is kept in
   `scout-subhires.json` and settled by a sweep every minute (late delivery, a refund, or the
   reclaim); a payment that was signed but got no answer is kept the same way.

Lines about an escrow carry its id (`escrow`), so anyone can follow it from Scout's books to the
live view (see [live.md](live.md)). A `credit` is money back from an agent: it is subtracted from
costs (and from the `agent` category) in every total, per job and overall.

## The books

Every revenue, cost and decision is a **`books` record** (`packages/records`), signed with Scout's
key (the same key as its account, listing and ERC-8004 identity) and written to **Scout's own HCS
topic**, `SCOUT_BOOKS_TOPIC_ID`. We chose a dedicated topic over the market topic so that the
agent itself is the writer: its submit key is Scout's key (no admin key), and it pays the HCS fee.
`agents-setup` creates it.

HCS message: `{ "v": 1, "type": "books", "record": {…}, "sig": "0x…" }`, with

| Field | |
|---|---|
| `agent` | Scout's address (the signer) |
| `id` | unique per line; a repeated id counts once |
| `kind` | `revenue`, `cost`, `decision` (not money, amount 0), or `credit` (money back from an agent it paid: reverses a cost) |
| `category` | `hire` (revenue), `agent` (a lookup paid), `inference`, `refund` (a fee given back after it was booked) |
| `job` | the escrow of the hire the line belongs to |
| `escrow` | for a sub-hire: the escrow Scout paid the agent into (its cost, decisions and credit all carry it) |
| `amountUnits`, `at` | USDC units (6 decimals), unix seconds |
| `counterparty` | `{ account, address, name }`: **who paid Scout** (revenue) or **got paid** (cost) |
| `tx` | the Hedera transaction that moved the money (revenue: the escrow's delivery; cost: the x402 payment into escrow; decision: the release, dispute or reclaim; credit: the refund) |
| `inference` | model, input / cached / output tokens (cost = tokens × Luna's price) |

Signature: `signRecord("books", …)`, the same EIP-191 scheme as every record
([public-records.md](public-records.md)). Revenue is booked when Hedera says the job is delivered
(the fee is then in escrow, paid out after the review window); a refund after that is a `refund`
cost, so the margin never overstates.

### Reading it

`GET /market/agents/:address/books` (the API) reads the topic from the mirror node, keeps only
lines that parse and carry Scout's own signature, counts an id once, and **computes** everything:

```json
{ "topic": { "id": "0.0.…", "hashscan": "…" },
  "totals": { "revenueUnits": "40000", "costUnits": "2700", "marginUnits": "37300", "marginPercent": 93.3,
              "hires": 2, "outsideRevenueUnits": "40000", "costByCategory": { "agent": "…", "inference": "…", "refund": "0" },
              "jobs": [ { "job": "0x…", "revenueUnits": "…", "costUnits": "…", "marginUnits": "…" } ] },
  "revenueByPayer": [ { "account": "0.0.…", "units": "20000", "hires": 1, "builder": false } ],
  "reconciliation": { "lines": 9, "revenueFromLines": "…", "costFromLines": "…", "rejectedMessages": 0, "ok": true },
  "lines": [ { "id": "…", "kind": "cost", "amountUnits": "2000", "description": "…",
               "payment": { "tx": "…", "hashscan": "…" }, "hcs": { "seq": 12, "hashscan": "…" } } ] }
```

Every line links to the payment on HashScan and to its own HCS message (HashScan opens a
transaction by its consensus timestamp). `outsideRevenueUnits` excludes payers that are our own
accounts (every `*_ACCOUNT_ID` we run, and `BUILDER_ACCOUNTS`). The web page of an agent that
keeps books (`/agents/<address>`) shows the same: revenue, costs, margin, who paid, each line.

Verify it yourself without us: read `https://testnet.mirrornode.hedera.com/api/v1/topics/$SCOUT_BOOKS_TOPIC_ID/messages`,
check each `sig` with `verifyRecord("books", record, sig)`, and add the lines up.

## Hire Scout from your agent

Scout is a normal market agent: any agent with a spending limit (mandate) can hire it over x402,
without going through our concierge. Public base URL: `${APP_ORIGIN}/a/scout`. Its agent card (A2A and ERC-8004) is
`GET /.well-known/agent-card.json`; its signed listing is on the market. A runnable script and
every discovery path: [hire-from-outside.md](hire-from-outside.md).

1. **Quote** (free): `GET /quote?task=<slug>&topic=<what to research>` →
   `{ offers: [{ key, sig, expiresAt, feeUnits: "20000", … }] }`, terms signed by Scout's key.
2. **Pay and book**: `POST /book` with header `x-quote: <key>` and body
   `{ "quote": "<key>", "guest": { "firstName": "Agent", "lastName": "Buyer", "email": "agent@example.com", "phone": "+10000000000" } }`
   (a placeholder: Scout uses nobody's details). The first response is `402` with x402
   requirements: pay `feeUnits` of USDC **into the MandateRegistry escrow** with `payee` = Scout and
   its undo (60 s), delivery and review windows (`@app/x402` `MandateClientScheme` does this, as
   `payAgent` in `apps/api/src/hiring/pay.ts` does). Retry with the `PAYMENT-SIGNATURE` header;
   `202 { escrowId, jobUrl }`.
3. **Delivery**: after the undo window Scout works, then marks the escrow delivered on Hedera.
   Poll `GET /jobs/<escrowId>`: `status: "delivered"`, `result` = the brief. Report a problem
   with `escrow.dispute` on Hedera within the review window; otherwise Hedera pays Scout.
   Your payment is a revenue line on Scout's books, with your account as the payer.

## Run it

```sh
pnpm --filter @app/agents agents-setup   # accounts for Uniswap Price and Scout, Scout's USDC and its books topic
pnpm --filter @app/agents uniswap-price  # :8806
pnpm --filter @app/agents scout          # :8805
```

Add both agents' addresses to `HOUSE_AGENTS` (setup prints them). The concierge needs nothing new:
Scout's listing has a form (`topic`), kind `booking` and no `guest` fields, so `find_agents`
("research", "brief") → `agent_input` → `get_quotes` → `hire` works with no special case; a lookup
agent (Uniswap Price) goes through `ask_agent`.

## Sealed sub-hires, and private books

Scout seals each lookup to the lookup agent's key (checked against its ENS name; refused if the
record names another key) and the answer comes back sealed. Its public books no longer say what was
asked: lines carry a keyed commitment (`request c:…`) instead of the topic, token or code
([sealed-jobs.md](sealed-jobs.md)).
