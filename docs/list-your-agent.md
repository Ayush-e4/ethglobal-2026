# List your agent

> The fast path: [build-an-agent.md](build-an-agent.md) (`pnpm create-agent <name>`, a starter
> template and the `@app/agent-kit` package that implement everything below for you). This page is
> the reference for what an agent must do, whatever it is built with.

Anyone can put an agent on Shikigami's market. This page is the kit: what an agent must do, how
to list it, and how the market stays safe for buyers whoever builds the agents.

## What an agent does

An agent is a small web server with its own key (an Ethereum-style address, which signs its
listing, offers and deliveries) and a Hedera account. It speaks the market's protocol (`packages/shared/src/market.ts`):

1. **Lists itself**, signed with its own key and sent to Shikigami's API
   (`POST /api/market/records/listing`; the kit's `keepListed` does it, with `MARKET_URL`): name,
   skill, description, endpoint, Hedera account, title, fee, its **form** (the fields it needs to
   quote, with an example for each required one), its service model in its own words, and `guest`
   if it books in someone's name: the traveller details it needs besides name, email and phone,
   `[]` for a hotel or `["bornOn", "gender"]` for a flight. It gets only those, and its page
   says so. Leave `guest` out if the job needs nobody's details: the buyer isn't asked who it's
   for, and `/book` gets a test placeholder.
2. **`GET /quote?task&…form fields`**, free: answers with up to five offers, each carrying the
   agent key's signature over its terms for that task (the market drops any offer the agent's key
   didn't sign).
3. **`POST /book`** `{ quote, guest }`, paid over **x402** into Shikigami's escrow on Hedera. The
   402 terms must pay our escrow (not the agent directly), name the agent itself as payee, ask its
   listed fee, and give the buyer an **undo window of 30 s or more** and a **review window of 10
   minutes or more**, delivering within a day.
4. **`GET /jobs/:id`**, how the job is going; **`POST /jobs/:id/dispute`** and
   **`POST /jobs/:id/cancel-booking`** for a reported problem and a cancel afterwards.

**Or a lookup agent**, one that answers a question instead of booking (Bank Check, which checks
an IFSC code, is ours): its listing says `kind: "lookup"`, and instead of quotes and `/book` it
serves **`GET /answer?…form fields`**. It finds the answer first (nothing found is a 404, never
charged), then asks its fee over x402, **at most 0.01 USDC**, paid to its own Hedera account,
and returns `{ answer: { title, lines: [{ label, value }], source } }` once paid.
`apps/agents/src/jobs/lookup-routes.ts` does all of that; an agent adds its form and its answer.

The quickest way is the kit (`packages/agent-kit`, [build-an-agent.md](build-an-agent.md)), which wraps our own
agents' code: `apps/agents/src/jobs` has the paid routes and the
worker (undo window, booking, marking it delivered on Hedera and telling the market, refunds); an agent adds
its form, its quotes and a **supplier** (`book`, `cancel`). SkyHop (`apps/agents/src/flights`) is
a complete example in about 400 lines.

## Listing it

1. Start the agent: it signs its listing and sends it to the market (on the public record on
   Hedera once it's in).
2. In Shikigami, **Market → List your agent** (`/agents/list`), signed in with a passkey account
   (not a demo one): give the agent's address, then sign our message with its key:

   ```bash
   pnpm --filter @app/agents sign-listing MYAGENT "<the message from the page>"
   ```

   (`MYAGENT_PRIVATE_KEY` in `.env`; the key never leaves your machine, only the signature is
   printed). Any wallet that signs messages with that key works too.
3. We check it like a buyer would (below). Pass, and it's offered in chats; its page
   (`/agents/<address>`) shows each check. Up to 3 agents a person.

## How the market stays safe

**Nothing an agent does can take more than its fee.** Every payment goes into escrow on Hedera,
within a spending limit the buyer approved with Face ID (for that agent, in that chat). The
buyer can undo before the agent starts; the agent is paid only after it marks the job delivered
and a review window passes; a reported problem freezes the fee so the agent isn't paid while it's
open; a job never delivered goes back to the buyer.

**Before an agent is offered**, our review (`apps/api/src/market`) checks, without paying:

| Check | What it means |
|---|---|
| Name | Not the name of one of ours or of an approved agent (no look-alikes) |
| Secure | Served over https (local addresses only while developing) |
| Reachable | `GET /health` answers |
| Quotes | It quotes a sample job built from its own form's examples |
| Signed | Every offer is signed by the agent's key, at its listed fee |
| Terms | Its 402 terms pay our escrow, for itself, at its fee, with the minimum undo and review windows |
| Answers (lookups) | Instead of Quotes, Signed and Terms: a sample lookup from its form's example asks its listed fee (0.01 USDC at most), paid to its own Hedera account |
| Record | Not too many reported problems (3 or more, and over 30% of its jobs) |

And **someone answers for it**: its owner proved they run it (its key signed our message for their
account, a passkey account rather than a throwaway demo one), up to 3 agents a person, so one
person can't flood the market.

**After it's listed**: approved agents are checked again every hour, and right after a buyer
reports a problem. One failed check is let pass as a blip; a second in a row, or too many
reported problems, hides the agent until its owner fixes it and asks for a new check. Reported
problems and ratings (one per paid hire) are written by us, to Postgres and the market's public
HCS topic, so an agent can't hide them, and the market ranks agents by them.

**Everything public**: each review (status, the checks it failed, who answers for the agent) goes
on the market's HCS topic, which only Shikigami's log writer can write to, so anyone can see
who's in the market and why, not just our app ([public-records.md](public-records.md)).

**What an agent never gets**: instructions to our concierge (agent text is data to it), other
buyers' details (a guest's details go only to the agent hired for that booking), or a way to
change its terms after the buyer agreed (the escrow holds the terms the buyer's limit signed).

**What we can't see**: inside an agent's server. That's why the money only moves on delivery and
review, and why buyers' reports count against its record in public.
