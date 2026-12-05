# Standing orders

A standing order is a job the assistant repeats on a schedule: it pays a lookup agent from the
market each time, within a budget the person approved, and tells them when something happens.

- "Tell me when ETH drops below 3,000 USDC": Uniswap Price is asked every 10 minutes, for
  0.002 test USDC a check. When the price is below 3,000, the chat (and Telegram, if linked) gets
  a message with the price and the payment on HashScan, and the order stops.
- "Every morning at 9, tell me what 1 UNI is worth in USDC": a daily report.

Only lookup agents (paid per answer, like Uniswap Price) can be used for now. A recurring Browse
job is not built.

## Consent

1. The person asks in their own words. The assistant calls `create_standing_order`. That only
   **proposes**: it saves the order as `proposed` and shows a card.
2. The card says, in plain words: which agent, how often, what one run costs, the most it can
   spend in all (runs and test USDC), until when, and when it tells them. "Nothing runs until you
   tap Start."
3. **Start** sends a message carrying `standingOrder: { id, start: true }` (like Approve on a
   connected tool's card). The server checks the order is the person's, in this chat and still
   waiting, and writes the message's words itself. The reply is made by the server with no model
   call: the order becomes `active` and its first check runs at once, so the person sees the first
   answer (or the limit to approve) right away. **Not now** declines it.
4. A card works for an hour. After that Start says to ask again.

The assistant can't start an order itself: there is no tool for it. `create_standing_order` is
also refused in a reply that read the web, a file or a connected tool (the turn's `readWeb` flag,
the same rule as `hire` and `ask_agent`), so outside text can't even propose one.

## Money

Each run is a normal paid lookup: the same code path as `ask_agent` (`hiring/lookups.ts`), so it is
sealed to the agent's key when the agent publishes one, written to `lookups`, and its receipt goes
on the public record. The agent must be the one the person approved (same address) and its fee must
not have gone up; otherwise the order pauses.

- **Demo accounts** pay from the shared demo wallet, under its caps (20 lookups a day per account,
  `DEMO_PER_USER_PER_DAY`, `DEMO_TOTAL_PER_DAY`) plus the standing order caps below.
- **Passkey accounts** pay from an on-chain limit (a mandate in MandateRegistry) in that chat for
  that agent, like `ask_agent`. With no limit that has room, the run doesn't happen: the order
  pauses (`needs_limit`) and the chat gets a limit card on **the order's own terms**: what is left
  of its budget as the limit's budget, its cost per run as the per-payment cap, until its end date
  (plus an hour), only that agent as payee. The card sends `standingOrderId` to
  `POST /chats/:id/limits/face-id`, so the server prepares exactly those terms. Once approved with
  Face ID, the card sends Start again and the order carries on. At Start this is the usual path for
  a passkey account: tap Start, then Face ID, and the first check runs.

The limit shows on the Wallet page with the others. Cancelling it there stops the payments: the
next run finds no limit and pauses the order with a new limit card.

## Limits (all checked in code, never by the model)

| What | Default | Env |
|---|---|---|
| Interval for a lookup agent | at least 10 minutes (or once a day at a time) | |
| Orders running or paused per person | 5 | `STANDING_MAX_ACTIVE` |
| Spent by one person's orders in 24 hours | 0.20 test USDC | `STANDING_USDC_PER_USER_DAY` |
| Spent by all demo accounts' orders in 24 hours | 0.50 test USDC | `STANDING_DEMO_USDC_PER_DAY` |
| Budget of one order | 1.00 test USDC at most | `STANDING_MAX_BUDGET_USDC` |
| How long one order runs | 7 days at most (the default end) | `STANDING_MAX_DAYS` |
| Failed runs in a row before it pauses | 3 | |

An order's budget is the smaller of what the person gave and cost per run × max runs. Before every
run: still active, the tick that is due, not past its end date, under its run count, and the budget
covers one more run. If not, it ends (`done`) and says why. A run past a daily cap is skipped
(`skipped`, nothing paid); the first skip says so in the chat, and runs carry on once the cap
allows.

## When it tells the person

Conditions are deterministic. The number is read from the agent's answer: the line named by
`field` (any case; the first line if none), and in "1 ETH = 3,412.50 USDC" the number after "=".

| Condition | Tells them | Then |
|---|---|---|
| `below` / `above` a threshold | once, when the number is below / above it | stops (`done`, `condition`) |
| `crosses` a threshold | each time the number crosses it, either way (not on the first run) | keeps going |
| `always` | every run (a report) | keeps going |

A run that meets nothing stays quiet; the card and Settings show its last value. A numeric
condition whose answer has no number counts as a failed run.

The message goes into the chat the order was made in, as an assistant message marked proactive,
with the lookup's answer card, and to Telegram if linked. It has the value, the condition, and the
HashScan link of the paid lookup. Alerts (`below`, `above`, `crosses`) go out during quiet hours,
like exact-time reminders: the person asked for them. Reports (`always`) wait until quiet hours end,
and nothing is paid for a report nobody would read.

## The worker

pg-boss queue `standing.tick`, job `{ orderId, at }` (the due time). Each tick:

1. Loads the order: it must be `active` and its `next_run_at` must equal `at` (else the job is
   stale and does nothing). Checks the end date, run count and budget, then quiet hours for a report.
2. **Claims the tick** in one transaction, under an advisory lock per person (one lock for all demo
   accounts, as their cap is shared): moves `next_run_at` to the next time only if it still equals
   `at`, checks the daily caps, and writes a `standing_runs` row (`paying`, or `skipped`). The row
   is unique per order and due time.
3. Queues the next tick, then pays and asks, then records the run (paid, value, transaction) and the
   order (runs, spent, last value), evaluates the condition and posts the message.

A retried or duplicate job finds the tick already claimed and pays nothing. A tick whose job was
lost (a restart between claiming and queueing) is queued again by a sweep every 5 minutes. Stopping
sets the status at once: no run starts after that. A run already paying finishes and is recorded
(it never resurrects the order), like a chat turn never stops in the middle of a payment.

## Seeing and stopping

- **The card** reads `GET /standing-orders/:id` (every 20 seconds while it can still change): status,
  runs, spent of budget, last value with its HashScan link, next check. **Stop** is immediate;
  **Resume** appears after a pause for failed runs.
- **The assistant**: "stop watching ETH" → `stop_standing_order(id)`. The turn's context note lists
  the person's running and paused orders with their ids; `list_open_loops` lists them too.
- **Settings → Standing orders**: the same, with a link to the chat.

## API (owner only: 401 signed out, 404 not theirs)

| Route | What |
|---|---|
| `GET /standing-orders` | `{ orders: StandingOrderView[] }`: running and paused, then those that ended in the last week |
| `GET /standing-orders/:id` | `StandingOrderView` |
| `POST /standing-orders/:id/stop` | `StandingOrderView` (`stopped`; a proposal becomes `declined`) |
| `POST /standing-orders/:id/resume` | `StandingOrderView`; 409 if it isn't paused or has ended |
| `POST /chats/:id/messages { text: "", standingOrder: { id, start } }` | Start / Not now; 409 `approval_expired` if it isn't waiting |

`StandingOrderView` (`packages/shared/src/standing.ts`): `id, chatId, title, agentName, skill,
schedule, condition, status (proposed|active|paused|done|stopped|declined), why, canResume,
feeUnits, maxRuns, budgetUnits, runs, spentUnits, lastValue, lastPayTx, lastRunAt, nextRunAt,
endsAt, createdAt`.

## Data

Migration `0032_standing_orders` (`apps/api/src/db/standing-schema.ts`):

- `standing_orders`: who and which chat, the agent (`skill`, `agent_name`, `agent_address`), its
  filled form (`input`), `fee_units` per run (fixed when proposed), `every_minutes` or `daily_at` +
  `timezone`, `condition` jsonb `{ kind, field, threshold }`, `max_runs`, `budget_units`, `ends_at`,
  `status`, `why`, `runs`, `spent_units`, `failures` (in a row), `last_value`, `last_text`,
  `last_pay_tx`, `last_run_at`, `next_run_at`, `started_at`, timestamps.
- `standing_runs`: one row per tick, unique (`order_id`, `due_at`): `status`
  (paying|paid|failed|skipped), `fee_units`, `value`, `pay_tx`, `fired`, `note`, `created_at`.

## How to test

Automated: `pnpm --filter @app/api exec vitest run src/brain/standing src/hiring/limits.test.ts`
and `pnpm --filter @app/web exec vitest run src/lib/standing.test.ts`. They cover: consent before any run,
untrusted-turn refusal, Start through the chat route without a model call, budget / max runs / end
date stops, the idempotent tick, the conditions, Stop, the caps, the pause after failures, the
limit card on the order's terms, quiet hours, the sweep, and the message posted.

By hand (a demo account is quickest):

1. In a chat: "Tell me when ETH drops below 5,000 USDC. Check every 10 minutes, at most 10 checks."
   (5,000 so it fires at once; use 3,000 to watch it run.)
2. The card shows Uniswap Price, every 10 minutes, 0.002 test USDC a run, 0.02 in all, until a week
   from now. Nothing is paid yet (Settings → Standing orders is empty).
3. Tap **Start**. The reply has the first answer card with its HashScan link. Below 5,000, it says
   so and stops; otherwise the card shows "Running · next check …".
4. "Stop watching ETH" (or **Stop** on the card, or in Settings): it stops at once.
5. A passkey account: Start shows a limit card for 0.02 test USDC at most, 0.002 a run; approve it
   with Face ID and the first check runs.

## Files

`apps/api/src/brain/standing/` (`config`, `condition`, `schedule`, `store`, `terms`, `tick`,
`notify`, `answer`, `tool`, `sweep`), `brain/routes/standing.ts`, `hiring/standing-limit.ts`,
`hiring/limit-routes.ts`, `chats/routes.ts`, `packages/shared/src/standing.ts`; web:
`components/chat/StandingOrderCard.tsx`, `components/chat/LimitCard.tsx`,
`components/settings/StandingOrders.tsx`, `lib/standing.ts`.
