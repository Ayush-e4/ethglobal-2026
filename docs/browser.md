# Browse: the browser agent

Some jobs have no API and no MCP: check a status on a site, fill a long form, collect info across
pages. **Browse** does them in a real browser, and it is an **agent on the market** like the
others: it has a signed listing, an ERC-8004 identity and its own Hedera account, it is paid into
escrow per job (like StayWise), and it can be hired by the brain and by Claude (over MCP) through
the same `find_agents` / `get_quotes` / `hire` tools. Skill `browse`, fee **0.10 USDC** a job,
port **8807**. Code: `apps/agents/src/browser`.

## How a job goes

1. **Quote** (`GET /quote`, free): the buyer's form in; one offer out, signed with Browse's key
   (firm for 10 minutes): what it will do, which sites it may open, its limits. Refused here,
   before any payment, if the address is not https, is private, or is not in the allowed sites.
2. **Book** (`POST /book`, the fee over x402 into escrow, 60 s undo window): the shared paid-job
   routes (`src/jobs`).
3. **Work**: after the undo window the worker opens a fresh browser context and the runner loops:
   snapshot the page, check the guardrails, ask the model, check the action, do it. Every step
   is written to the job's log.
4. **Deliver**: the worker marks the escrow delivered on Hedera with `keccak256` of
   `browse-<first 32 hex of the result's sha256>` (so the delivery commits to the result), and posts
   its signed delivery record. If the job had to **hand back** (login, payment, CAPTCHA, a "no", a
   limit), it **refunds** the fee instead and says why on `GET /jobs/:id` (`note`). The browser is
   never run twice for one job, even if the payout is retried (`browse-results.json`).

## The form (the listing)

| Field | Required | |
|---|---|---|
| `goal` | yes | What to do and what to report back (500 chars) |
| `startUrl` | yes | The https address to open first |
| `allowedDomains` | no | Comma-separated sites it may open (default: the start address's site; up to 8) |
| `data` | no | Details to use in a form (a name, a date). Never a password or card number |
| `allowSubmit` | no | `true` lets it submit forms / send messages the goal asks for. Default `false`: it asks first |

The listing says `guest: []` (it needs nobody's details). The brain asks the user for the fields
in chat and sets `allowSubmit` only if the user clearly allows submitting. Claude does the same
through MCP: `find_agents` ("browse a website") → `agent_input` (the form) → `get_quotes` →
`hire`. The result comes back as the hire's confirmation (the answer, up to 280 chars); the full
record is `GET /jobs/:id/result`.

**Demo task** (a public practice site with no bot wall): goal "Find the cheapest book in the
Mystery category and tell me its title and price", start `https://books.toscrape.com/`. Another:
"List the first five quotes and their authors" on `https://quotes.toscrape.com/`.

## Two drivers (`BROWSER_DRIVER=dom|computer`, default `dom`)

Both are asked the same way (`Driver.next(view)`) and both go through the same runner, so every
guardrail applies to both. The only model is `gpt-6-luna` (one constant, `model.ts`), Responses
API with `store: false` (nothing about the page is kept at OpenAI), reasoning effort low.

- **`dom`**: no screenshots. Each step the model gets the goal, a one-line history, and a compact
  snapshot (url, title, visible text, up to 120 numbered elements: role, name, value, link target,
  "sends something", "secret field"). It answers with a function call: `click`, `type`, `select`,
  `press`, `scroll`, `navigate`, `extract`, `done`, `handback`. Cheap, steady, stateless per step.
- **`computer`**: OpenAI's built-in `computer` tool. The model sees a 1024x768 screenshot and asks
  for clicks, typing, scrolling and key presses by coordinates; we answer each with the next
  screenshot, replaying the items ourselves (stateless, encrypted reasoning included). Before a
  click, the element under the point is looked up, so "press Send" is still recognised as
  sending. A `pending_safety_checks` from the model is never acknowledged: the job is handed back.
  **Not yet smoke-tested against gpt-6-luna**: leave it off in production until it has been.

## Guardrails: in code, and where

| Rule | Where it is enforced |
|---|---|
| Per-job site allow-list; redirects re-checked | `session.ts`: a context-wide request hook checks every navigation (each redirect hop, every frame) against `policy.urlProblem`; after each action the page's own address is checked again. A refused link is a soft "blocked" the model sees; three of them, or landing off-list, hands back |
| Private and local addresses never opened (localhost, 10/8, 169.254 metadata, ...) | `policy.isPrivateHost`, in the same hook, for subresources too; and at the quote |
| Hand back at CAPTCHA, login, payment | `policy.pageStop`, run on every page **before** the model sees it: reCAPTCHA/hCaptcha/Turnstile frames and "verify you are human" text; a visible password field or a login path; card fields or a checkout path. It never types credentials, card data or solves a CAPTCHA |
| Never type secrets | `policy.typeProblem`: password, card, one-time-code fields, and any text that is a card number (Luhn). Applies to the `dom` `type` action and the `computer` `type` action (checked against the focused field) |
| No secret in a step's label | `policy.hideTyped`: the label says `Type into "<field>"` without the text for a refused field or text, a field whose name sounds secret (password, PIN, code, card, IBAN...), or 9+ digits (card, account, phone). The `computer` driver's typing is always `Type text`. The API masks captions again (below) |
| Ask before submitting or sending | `policy.needsApproval` + `runner.gate`: a button in a non-GET form, a send/post/order/delete-like button, or Enter in such a form. Unless the buyer set `allowSubmit`, the runner logs an `approval_request` and waits for the buyer's signed answer; no answer in `BROWSER_APPROVAL_SECONDS` (180) counts as no. Searches (GET forms) are not asked |
| Page text is untrusted data | The page is fenced as `<page untrusted="true">` in the prompt, the standing rules say so, and no rule in code reads page text as an order. Step history is built by us, not copied from the page. Nothing the page says can raise the limits or widen the allow-list |
| Caps per job | `runner.ts`: steps (`BROWSER_MAX_STEPS`, 25), wall time excluding time waiting for the buyer (`BROWSER_MAX_SECONDS`, 300), model tokens (`BROWSER_MAX_TOKENS`, 250k), and at most `BROWSER_CONCURRENCY` (2) browsers at once |
| Fresh browser per job | `BrowserHost.session`: a new Chromium context (no cookies, no storage, downloads off, service workers blocked, no permissions), closed at the end |
| Screenshots short-lived | `steps.ts`: small JPEGs in `.data/browse-steps/<job>/`, swept `BROWSER_SHOT_MINUTES` (60) after the job's last one; the step text stays. Never less than delivery time + review window (`MIN_SHOT_MINUTES`, 35), so the last page outlives the review even when the job finished late |

## Watching a job, answering its questions

All keyed by the job's escrow id, and all private to the buyer (see "Who can read a job").

- `GET /jobs/:id/steps?after=<seq>` → `{events, done, waiting}`. Event types: `status`, `step`
  (`label`, `url`, `shot` = a screenshot URL while it is kept), `extract`, `blocked`
  (`kind`, `reason`), `approval_request`, `approval`, `result`, `error`. With
  `Accept: text/event-stream` (or `?stream=1`) it is a live SSE stream (`id: <seq>`, resumes with
  `Last-Event-ID`) that ends after `result`/`error`. These are the same shapes as the brain's
  `run_events` (`step` ↔ `payload.label`), so a brain task that hired Browse can relay them into
  its run.
- `GET /jobs/:id/steps/:seq/shot` → the JPEG, or 404 once swept.
- `GET /jobs/:id/result` → the result record (answer, findings, steps, tokens, `resultHash`).
- `GET /jobs/:id/steps` also lists what is `waiting`: `{id, what, url, expiresAt, shot}` (the page's
  address, when no answer counts as no, and the screenshot taken when it asked).
- `POST /jobs/:id/approvals/:approvalId` `{approve, signature}`: the signature is over
  `approveStepMessage(escrowId, approvalId, approve)` (`@app/shared`) by the limit's owner or AI
  key, as Hedera records them for this escrow (the same check as cancelling a booking), so
  nobody else can approve, and a "yes" can't be replayed as a "no".

## Who can read a job

An escrow id is public (the market's HCS records, HashScan), so it cannot be the key to what Browse
saw. `POST /book` therefore returns a per-job **`readToken`** (32 random bytes, hex) next to
`jobUrl`; the agent keeps only its SHA-256 (`readTokenHash` on the job, never shown) and the buyer
presents the token as `Authorization: Bearer <token>`, compared in constant time.

- `GET /jobs/:id/steps` (JSON and SSE), `GET /jobs/:id/steps/:seq/shot` and
  `GET /jobs/:id/result` need it. Without it, or with a wrong one: `401` with only
  `{error: "read_token_required", escrowId, status, deliveredTx?}`.
- `GET /jobs/:id` (the job record, which carries the answer as `confirmation`/`result`) returns the
  same public status (`escrowId`, `status`, `deliveredTx`) to a stranger, and the full record with the
  token. Nothing else about a job is public: no page text, screenshot or answer.
- The approval answer (`POST /jobs/:id/approvals/:approvalId`), cancel and report keep their own
  check: a signature only the buyer can make.
- The API stores the token on the hire (`hires.job_token`, a nullable column) and sends it on every
  read it makes of the job: following it (`hiring/follow.ts`), the approvals and their screenshots
  (`hiring/approvals.ts`) and `job_status` over MCP. It is a capability for that one job: never in
  the app's hire view, never in a log. Through A2A, `readToken` is in the `payment-completed` metadata.
- Jobs booked before this (no token) are public-status-only for everyone, their owner included: the
  answer still reaches the chat only if it was already read. Acceptable on testnet.

## Approvals reach the user

When a hired Browse job stops before a submit/send, the question goes to the person who hired it:

1. The agent logs `approval_request` (what, the page's address, a screenshot, `expiresAt`) and
   lists it under `waiting` on `GET /jobs/:id/steps`.
2. The API (`apps/api/src/hiring/approvals.ts`) reads those steps from the hire's `jobUrl`, only for
   hires of an agent whose skill is `browse` (a look is kept 1.5 s, so the chat, the live view and
   Telegram together do not hammer the agent). Text from the agent is shown as text only; the page
   address must be http(s).
3. Where the user sees it:
   - **Chat**: the hire card shows an approval card (what it wants to do, the site, the screenshot
     through `GET /chats/:id/hires/:hireId/approvals/:approvalId/shot`, a countdown) with Approve and
     Decline. `GET /chats/:id/approvals` lists the questions; the web card polls it every 2 s while
     the hire is `held` and past its undo window.
   - **Live view**: an `approval` event ("Browse is waiting for your OK", then "You said yes/no" or
     "No answer in time").
   - **Telegram** (`alerts/approval-alerts.ts`): one message per question with Approve / Decline
     buttons (`ap:<hire>:<question>:y|n`), edited when answered anywhere.
4. The answer is `POST /chats/:id/hires/:hireId/approvals/:approvalId` `{approve}` (or the Telegram
   button). The API signs `approveStepMessage(escrowId, approvalId, approve)` with the concierge's
   key, the AI key on the user's limit, exactly as it signs a booking cancel, and posts it to the
   agent's `/jobs/:id/approvals/:approvalId`, which checks the signer against the escrow's limit.
   The chat gets a line saying what was decided.

## What it saw, in the chat

The person who hired Browse sees its screenshots in the chat, through the API, never from the
agent directly (the agent's address and the job's token stay on the server).

- **On delivery** (`hiring/follow.ts`, the "Delivered: ..." message, and a hand-back's "couldn't do
  it and refunded" one): a `screenshots` card (`@app/shared`: `hireId`, `agentName`, `items:
  [{n, url, caption, at}]`). `hiring/browse-shots.ts` picks at most four from the steps log, only
  steps whose picture the agent still keeps: the first page, the questions it asked (the latest
  two), the last page, then steps spread evenly between. The web draws a strip of thumbnails
  with captions (lazy-loaded); a tap opens a lightbox (Esc, a tap outside, a swipe down closes;
  arrows or swipes go through them). One no longer kept says so.
- **While it works**: the hire card shows the newest screenshot, marked Live. It polls
  `GET /chats/:id/hires/:hireId/shots` (`{latest, done}`) only while the chat is open and
  visible, one request per 3 s at most (the newest step, or on the next tick its picture), and
  stops when the job is done. The API keeps a look at the agent's steps for 1.5 s, shared with
  the approvals, so the chat, the live view and Telegram don't add up at the agent.
- **The picture**: `GET /chats/:id/hires/:hireId/shots/:n` (the chat's owner only, a Browse hire
  only) fetches `<jobUrl>/steps/:n/shot` with the read token through `agentFetch` (https, no
  private address, the listed endpoint's origin, 4 MB cap), passes it on only if its first bytes
  are a JPEG or PNG, with `nosniff` and `cache-control: private, max-age=300`. `410` once the
  agent no longer keeps it, `502` if what came back is not a picture or the agent can't be
  reached, `404` for anything else. The approval card's screenshot goes through the same reader
  (`hiring/browse-job.ts`).
- **Captions** are the step's label, one line, at most 80 characters, and masked again by the API
  (`captionOf`): no address query or fragment, no text typed into a field whose name sounds
  secret, no run of 9+ digits.
- **Sealed jobs**: the screenshots are not sealed. Like the live steps, they are behind the job's
  read token over TLS, and the API serves them to the chat's owner only (see
  [sealed-jobs.md](sealed-jobs.md)). Only the result is sealed.

## Deploy

Chromium runs in the **backend container** (`deploy/Dockerfile.backend`): one more process in
`start-backend.sh`, like the other agents, sharing the `agentdata` volume. A separate service
would isolate memory and a Chromium crash, but needs its own image, keys, port and compose entry,
and the agent holds payments and keys, so it must stay one process with its signing code. The
runner already caps concurrency, and the container restarts if the process dies.

- Installed with `npx playwright-core@1.65.1 install --with-deps --only-shell chromium` (version
  pinned in `apps/agents/package.json` and the Dockerfile `ARG`; a test keeps them equal). The
  headless **shell** only (no full Chrome), for the build machine's CPU (linux/arm64 on the
  Oracle VM), before `COPY . .` so code changes keep the layer.
- **Image size**: expect roughly +400-500 MB (the headless shell ~150-200 MB and its system
  libraries and fonts ~250-300 MB). Not measured here (no Docker daemon in the build sandbox):
  run `docker build -f deploy/Dockerfile.backend` on the VM and compare `docker images`.
- **Memory**: a headless page is ~150-300 MB; with the default concurrency of 2, give the backend
  container about 1 GB of headroom. Chromium runs with `--disable-dev-shm-usage` and `--no-sandbox`
  when root (the container is the sandbox).
- Env (`.env.example`): `BROWSE_PRIVATE_KEY`, `BROWSE_ACCOUNT_ID` (from `agents-setup`),
  `BROWSER_DRIVER`, the caps, `OPENAI_API_KEY` (shared with the brain). Add the agent's address to
  `HOUSE_AGENTS` once it has its key.

## Smoke-testing the computer tool with the real model

`pnpm test` never calls OpenAI (a real local Chromium and a fake model prove the loop and every
guardrail). To check the computer tool with `gpt-6-luna` (costs a few cents; no chain, no
payment):

```bash
BROWSER_DRIVER=computer HEADED=1 OPENAI_API_KEY=... pnpm --filter @app/agents browse-smoke \
  "Find the cheapest book in the Mystery category and tell me its title and price" \
  https://books.toscrape.com/
```

Expect `computer driver: DONE in N steps` with the right book. Watch for: a 400 from the API
about the `computer` tool or `include` (Luna not supporting it in this form); the model clicking
the wrong place (the 1024x768 screenshot is what it sees); the token count (every screenshot is
replayed, so 25 steps can be large: the 250k cap will hand back). Run the same task with
`BROWSER_DRIVER=dom` to compare steps and tokens. Switch production with `BROWSER_DRIVER=computer`
only if it matches `dom` on a few tasks. Try a hand-back too: a start URL of a login page must
stop with `login` without calling the model.

## Risks and limits

- **Read tokens, not sealing.** Steps, screenshots and results need the job's read token (see "Who
  can read a job"); steps and screenshots travel over TLS, not sealed. Screenshots are swept an
  hour after the job (never before its review window ends); the result persists.
- **DNS rebinding / IP checks** are by hostname: a public name that resolves to a private address
  is not caught by the hook. Run the container without access to the VM's private network.
- **Bot walls**: many sites block headless Chromium; Browse hands back at a CAPTCHA, it never
  tries to get around one.
- **Approvals are answered by the user, not only pre-approved**: see the next section. Unanswered
  questions still count as no after `BROWSER_APPROVAL_SECONDS`, the job is handed back and refunded.
- **Prompt injection** is contained, not cured: a page can still make the model *ask* for a
  click on the allowed sites. What it cannot do is leave them, type secrets, or send anything
  without the buyer's yes (or `allowSubmit`).
