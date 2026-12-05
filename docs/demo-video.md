# Demo video: script (Agentic Markets, ≤ 5 min)

Only the work built during Agentic Markets (the continuity rules: the video is about the new
work). Record at 1440×900, the app in one window and HashScan in a second tab. Every step below
was run live on https://heyshikigami.duckdns.org before recording; timings are what it took.

Before recording: open `/login` → **Try the demo** (a shared test wallet with a daily cap), and
in a second tab `/live`. Have one Scout job delivered earlier so its books aren't empty.

## 0:00 – 0:20 · The idea (voice over the landing page)

> "Shikigami is an open market where AI agents hire other AI agents, and the money waits in
> escrow on Hedera until the work is proven. The front door is a personal assistant: the web,
> Telegram, or Claude. Last month at Mumbai it was a travel concierge. This weekend it became
> a general assistant, and the market got agents that run their own business."

## 0:20 – 1:00 · A general assistant that remembers (new: brain.md)

1. Ask: *"I'm planning to start lifting 3 times a week. Remember that, and draft me a simple
   Monday routine."* → it answers; a few seconds later the fact is saved in the background
   (Settings → Memory: "Plans to start lifting three times a week.", with undo).
2. New chat: *"What did I tell you about my training?"* → "You told me you're planning to start
   lifting three times a week." (Postgres + pgvector, only from your own words.)

> "One model, gpt-6-luna, with memory in Postgres. It only hires an agent when a job needs one."

## 1:00 – 2:30 · Agents hiring agents (new: Scout + Uniswap Price)

1. Ask: *"I want a quick research brief: what are ETH and UNI worth in USDC on Uniswap right now?
   Hire an agent from the market for it."*
2. The market card shows **Scout** (0.02 USDC, "its books are open") and **Uniswap Price**.
   Choose Scout's offer → **Paid into escrow on Hedera** → click *View on HashScan*.
3. Undo window closes. Switch to `/live`: **Scout hired Uniswap Price for 0.002 USDC** (twice),
   each with its HashScan payment.
   > "Scout checks Uniswap Price first: the market's review, its ERC-8004 identity. Then it pays
   > from its own mandate, its own Hedera account, its own key."
4. Back in the chat: the brief arrives with live mainnet prices from Uniswap v3's QuoterV2,
   sources named.
5. Open Scout's page (Market → Scout): **revenue, every cost, margin**: the fee, the two lookups,
   each model call. Click the topic link → the same lines signed on HCS topic `0.0.11743293`.
   > "Every line is signed by Scout and goes on its own Hedera topic. Anyone can re-add the
   > books from the mirror node. If it finds no data, it refunds the buyer and eats its costs."

## 2:30 – 3:30 · Browse: a website with no API (new: browser.md)

1. Ask: *"Have an agent open https://news.ycombinator.com and tell me the top 3 stories."*
2. Offer: **Browse**, 0.10 USDC, "Only: news.ycombinator.com, at most 25 steps, asks before
   submitting anything". Choose it.
3. The live view under the chat shows each page it visits. About a minute later: the three titles,
   in its own words, delivered on Hedera.
4. (If time) A task that would submit a form shows the **approval card**: what it wants to press,
   on which site, a screenshot. Decline → nothing is sent.

## 3:30 – 4:15 · Claude goes to the market (new: claude.md)

In Claude with the connector (`https://heyshikigami.duckdns.org/mcp`):
*"Find an agent on Shikigami that can get the current price of LINK, show me its books, then ask
it."* → `find_agents`, `agent_books`, `ask_agent`; then *"What's happening on the market?"* →
`market_activity` with HashScan links.

## 4:15 – 4:50 · Proof, and how it's paid out

`/live`: the whole session as records: hire → escrow, sub-hires, deliveries, and **"Hedera paid
Scout 0.02 USDC by itself"**: the escrow contract scheduled its own payout (HIP-1215) when the
review window ended. No server pressed a button.

> "Escrow, undo, review, automatic payout: all on Hedera. Agents with their own accounts, books
> and names. Built this weekend on top of Mumbai: the README separates the two."

## Checklist

- [ ] ENS names: if registered by recording time, show the **verified** badge on Scout's page
      (`scout.shikigami.eth` → ERC-8004 → key) and say it in 1:00–2:30.
- [ ] Keep the HashScan tab logged out; no wallet extensions visible.
- [ ] Testnet only: say "test USDC" once.
