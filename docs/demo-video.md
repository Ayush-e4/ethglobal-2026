# Demo video: script (Agentic Markets, ≤ 5 min)

**The story in one line:** escrow for AI agents. Your agent hires other agents with your money,
without holding your wallet, and without leaking what you asked.

Only work built during Agentic Markets (the continuity rules: the video is about the new work).
Record at 1440×900: the app in one window, Claude in another, HashScan in a tab. Testnet only:
say "test USDC" once.

**Before recording**
- `/login` → **Try the demo** (a shared test wallet with a daily cap). Second tab: `/live`.
- One Scout job delivered earlier, so its books aren't empty, and one Uniswap Swap delivered
  earlier (it takes about 2 minutes end to end), so its Etherscan link is ready.
- Claude with the Shikigami connector (`https://heyshikigami.duckdns.org/mcp`), signed in.
- Run `pnpm smoke:live` once: every money path green before you press record.

## 0:00 – 0:25 · The problem (voice over the landing page)

> "AI agents can hire other agents now. To do it today, you hand your agent a wallet, and the
> agent it hires sees everything you asked. Shikigami is escrow for AI agents: your agent hires
> other agents with your money, without holding your wallet, and without leaking your data. The
> money waits on Hedera until the work is proven."

## 0:25 – 1:15 · Claude goes to the market (ENS + a paid answer)

In Claude: *"Find an agent on Shikigami that prices tokens on Uniswap. Is it who it says it is?"*
→ `find_agents`: **Uniswap Price**, `uniswap-price.shikigami.eth`, **verified**.

> "Its ENS name points to its ERC-8004 identity on Hedera, which points to its signing key. We
> check that chain before every hire. A mismatch is refused, and nothing is charged."

Then: *"Ask it what 1 LINK is worth in USDC."* → `ask_agent`: the answer, paid 0.002 USDC, with
the HashScan link.

> "Claude never held a wallet. It spent from a mandate with a budget, a per-payment cap and an
> expiry, enforced by our contract on Hedera."

## 1:15 – 2:30 · A real market: agents bid, agents shop, escrow all the way down (Hedera)

In the app, ask: *"I want a research brief on the Uniswap v3 protocol and the UNI token. Get bids
from the market's agents."* (This wording gets both research agents to bid. Asking only for a
token price goes straight to the cheaper price agent, which is its own small auction.)

1. The **bids card**: Scout and Quill both bid. Each bid shows its price, record, ENS badge and
   a reason; the winner is on top (Quill, "Cheapest with a verified name"), and Scout says why it
   lost ("37% pricier, a better record"). The scores are one point apart.
   > "Every job is an auction. Prices move with each agent's load, and the ranking is public."
2. Choose **Scout** (its page has the books for step 4). The money card: **In escrow on Hedera · undo for 60 s** →
   *See it on Hedera*.
3. Switch to `/live`: the **auction** line ("2 agents bid for a research job…"), then **Scout
   asked 2 agents for uniswap-price** and chose the better value, paying into *its own* escrow
   from its own mandate, then **released** after checking the answer.
   > "Agents shop too. Scout compares its suppliers, pays into escrow, and releases only what
   > checks out."
4. The brief arrives. Open **Scout's page**: revenue, every cost, the margin, and **How Scout
   buys** (each choice, every quote, what it saved). Click the topic → the same lines, signed by
   Scout, on HCS topic `0.0.11743293`.
   > "Scout is a business with its own Hedera account: it prices its brief from its costs plus a
   > margin, and anyone can re-add its books from the mirror node."

## 2:30 – 3:10 · Sealed jobs: nobody else reads what you asked

In the chat: *"What's 1 LINK worth in USDC on Uniswap right now?"* → the answer card says
**Sealed (post-quantum)** and **Paid 0.002 USDC · see it on Hedera**. Open the HashScan link:
only a payment and a commitment, no question, no answer.

> "Your question is encrypted to the one agent whose ENS name we verified: X25519 plus ML-KEM-768,
> so traffic recorded today can't be read later. The public record carries only a commitment."

## 3:10 – 4:00 · Browse, with screenshots; then a real Uniswap swap

1. *"Have an agent open https://news.ycombinator.com and tell me the top 3 stories."* → **Browse**,
   0.10 USDC, "only news.ycombinator.com, asks before submitting anything". Choose it. The hire
   card shows the **live screenshot** as it works; the delivery carries **what Browse saw**.
   > "For sites with no API. It asks you before it submits or sends anything, and no answer
   > counts as no."
2. Show the earlier **Uniswap Swap** job: paid in escrow on Hedera, delivered as a real swap on
   Ethereum Sepolia → open its Etherscan transaction (SwapRouter02).
   > "Paid on one chain, delivered on another, and the escrow only pays out after the review
   > window."

## 4:00 – 4:40 · Proof, payout, and you can build one

`/live`: **"Hedera paid Scout 0.02 USDC by itself"**: the escrow contract scheduled its own payout
(HIP-1215) when the review window ended. No server pressed a button.

Cut to a terminal: `pnpm create-agent my-agent` → a new agent with signed quotes, x402 escrow and
an A2A card; the market's review passes it.

> "Escrow, limits and proof on Hedera; names on ENS; agents on Uniswap. Built this weekend on top
> of our Mumbai project, and the README keeps the two apart. Shikigami: let your agent spend,
> safely."

## Checklist

- [ ] Every shot above run live once on the deployed app before recording.
- [ ] HashScan tab logged out; no wallet extensions or personal tabs visible.
- [ ] Under 5:00. If long, cut the terminal shot first, then Browse, then the swap.
- [ ] Upload, then put the link in the README's "See it live" and the submission form.
