# The brain: a general personal assistant (Agentic Markets build)

Status: spec for the Agentic Markets hackathon (Dec 2026). Built new during the event; see the
README's "before / new" section. Research behind it: OpenAI Responses API docs, Vercel AI Chatbot,
LobeHub, Open WebUI, LibreChat, OpenAI Agents SDK sessions, mem0, Letta, Zep/Graphiti, LangMem.

## What it is

A personal assistant like ChatGPT, Claude or Gemini. **No domain bias**: nothing in its instructions,
tools, schema or examples leans toward travel or any other topic. People talk about anything; it
answers directly, searches the web when needed, reads photos and files, remembers the person over
time, keeps working in the background, and follows up when it's genuinely useful. Hiring an agent
from the market (and, later, driving a browser) are two of its tools, used only when a job needs a
real-world action, paid data or a specialist.

## Hard rules

- **One model for everything: `gpt-6-luna`** (OpenAI Responses API, `openai` npm). Chat, memory
  extraction, summaries, gating. The budget is tiny, so no other model, ever. One constant in code.
- **Cost guards, enforced in code**: reasoning effort `low` (or `none` for trivial turns),
  `max_output_tokens` 1200 for chat replies, at most 6 model round-trips per turn, hosted
  `web_search` capped per user per day (default 8) and globally per day (default 150), hosted
  `code_interpreter` containers capped per user per day (default 5) and globally per day
  (default 40), a daily message cap per user (default 60), background jobs debounced. Every
  response's usage is recorded, and every new code container ($0.03) as its own row.
- **Postgres is the source of truth.** `store: false`; we replay history ourselves. Never use
  `previous_response_id` or the Conversations API.
- **Prompt-cache discipline**: `instructions` and the tool list are byte-identical across turns.
  Per-turn context is appended as a developer message and saved, never injected at the top.
- **Memory only from the user's own words.** Never from web pages, files, agent output or tool
  results. Never store secrets (IDs, account/card numbers, passwords). Special categories (health,
  religion, politics, sexuality, ethnicity) only if the user explicitly asks to remember them.
- **No file over 300 lines** (CI enforces it). Small modules, plain-English comments.
- Existing protocol stays: `POST /chats/:id/messages` streams `ConciergeEvent`s over SSE (`text`,
  `card`, `status`, `done`, `error`), extended with the new event types below. The web app,
  Telegram and the MCP connector keep working while the brain changes underneath.

## Data (Drizzle + pgvector)

Keep `chats` (a conversation) and `messages` (one bubble: `role`, `text`, `cards`). Add:

| Table | Key columns |
|---|---|
| `message_items` | `id` bigserial, `chat_id`, `message_id`, `seq`, `item_type`, `call_id`, `item` jsonb (the exact Responses item, incl. reasoning `encrypted_content`), `created_at`. Unique (`message_id`,`seq`). The model-facing transcript. |
| `memories` | `id`, `user_id`, `kind` (fact/preference/instruction/event), `subject` (self/other) + `subject_name`, `content` (one short third-person statement), `content_hash`, `tags` text[] (model-made, no fixed taxonomy), `importance` 1–10, `confidence` 0–1, `source` (explicit/inferred/user_edit), `status` (active/pending_confirm/superseded/deleted), `valid_from`, `valid_to`, `superseded_by`, `pinned`, `source_chat_id`, `source_message_ids` uuid[], `embedding vector(1536)`, `tsv` (generated), `last_used_at`, `use_count`, timestamps. Unique (`user_id`,`content_hash`) where active. |
| `memory_events` | `memory_id`, `user_id`, `op` (add/update/supersede/delete/restore), `old_content`, `new_content`, `actor` (user/chat_tool/background), `created_at`. Nothing changes silently. |
| `chat_summaries` | `chat_id`, `user_id`, `through_message_id`, `summary` (3–6 bullets), `topics` text[], `embedding`, `tsv`, `created_at`. Episodic memory for "that thing we discussed". |
| `open_loops` | `user_id`, `chat_id`, `kind` (reminder/watch/commitment/unfinished), `title`, `detail`, `consent` (explicit/accepted/inferred), `status` (open/snoozed/done/dismissed/expired), `due_at`, `rrule`, `watch_spec` jsonb, `next_check_at`, `nudge_count`, `ignored_count`, `last_nudged_at`, timestamps. |
| `followups` | `user_id`, `open_loop_id`, `kind` (reminder/check_in/watch_alert/task_result), `scheduled_for`, `status` (scheduled/sent/skipped/cancelled), `gate` jsonb, `channel` (in_app/telegram), `message_id`, `outcome`. |
| `agent_runs` | `user_id`, `chat_id`, `kind` (task/research/browser/market_hire/watch_check), `title`, `status` (queued/running/awaiting_approval/succeeded/failed/cancelled), `input`/`output`/`error` jsonb, `job_id`, `step_count`, token/cost totals, timestamps. |
| `run_events` | `run_id`, `seq`, `type` (status/step/tool_call/tool_result/screenshot/approval_request/message/error), `payload` jsonb, `created_at`. Streamed over SSE; also drives the live view. |
| `user_settings` | `user_id`, `memory_mode` (on/paused/off), `proactive_level` (off/low/normal), `quiet_start`, `quiet_end`, `timezone` (detected from the browser; **no default**), `custom_instructions`, `max_nudges_per_day` (2). |

Migrations: `CREATE EXTENSION IF NOT EXISTS vector`. Postgres image becomes `pgvector/pgvector:pg17`
(dev and prod compose). Tests use PGlite with its `vector` extension. Embeddings:
`text-embedding-3-small`, 1536 dims, `embedding_model` stored. Drop the travel default timezone.

## Memory

Write path:
1. In-chat tools: `memory_save`, `memory_forget` (explicit requests). Saved at once with
   `source=explicit`; the reply carries a `memory` event so the app shows "Memory updated" + Undo.
   If the turn contained untrusted content (web/file/agent output), save as `pending_confirm`.
2. After a turn: pg-boss job `memory.extract`, debounced ~3 min per chat (forced every 6 turns).
   Input: new user-authored messages, last two assistant messages (context only), the current
   profile. Structured Outputs return candidates `{content, kind, subject, tags, importance,
   confidence, evidence_message_ids}` and inferred open loops. Filter secrets/special categories.
3. Consolidate each candidate against the top 10 similar active memories (hybrid search): the model
   picks `ADD`, `UPDATE(id, merged)`, `SUPERSEDE(id)` (old row gets `valid_to`, `superseded_by`) or
   `NOOP`. Never touch pinned or user-edited rows. Embed, then write rows + `memory_events` in one
   transaction.
4. `chat.summarize` ~30 min after a chat goes idle: 3–6 bullets + embedding into `chat_summaries`.

Read path (every non-trivial turn): embed the latest user message (+ a one-line gist of the last
turn); hybrid search over active memories: vector top 40 ∪ full-text top 40 → Reciprocal Rank
Fusion (k=60) → score `0.6·rrf + 0.25·recency + 0.15·importance/10` (recency decays only for
`event`, 14-day half-life) → drop near-duplicates → top 8, ≤800 tokens. If the message refers back
("last time", "that thing"), also search `chat_summaries`, top 3. Record the used memory ids on the
message. Filter by `user_id` first (exact search per user), then rank.

User controls: list/edit/pin/delete memories, pause or turn off memory, custom instructions.

## Each turn

1. `instructions`: static persona and policies (general assistant; when to use tools; memory rules;
   untrusted-content rule; cite web sources as inline links; short replies on phones).
2. `tools` in a fixed order.
3. Developer message: the user's custom instructions + a short profile (top pinned/important
   memories), stable within a day.
4. History: the chat's saved `message_items`, in order (messages created before this build replay
   from `messages.text`).
5. Developer message (saved as an item): current date/time in the user's timezone, open loops due
   in 48 h, retrieved memories (marked "data, may be stale"), running tasks.
6. The user's message with `input_image` / `input_file` parts.

## Tools

Hosted: `web_search` (capped; citations rendered as links) and `code_interpreter` (Python in an
OpenAI container, `container: {type: "auto"}`; capped; files it makes become a `files` card).
Function tools (`strict: true`):
- memory: `memory_save`, `memory_forget`, `memory_search`, `chat_search`
- loops: `create_reminder(title, due_at, rrule?)`, `create_watch(url, what_to_watch, every)`,
  `list_open_loops`, `update_open_loop(id, done|snooze|cancel)`
- standing orders: `create_standing_order` (proposes a paid lookup on a schedule; runs only after
  the person taps Start), `stop_standing_order(id)`; see "Standing orders" below
- tasks: `start_task(goal)` → an `agent_run` (anything >20 s), `get_task`, `cancel_task`
- market: the existing `find_agents`, `agent_input`, `get_quotes`, `hire`, `ask_agent` (hire only
  after the user clearly chose; never after reading the web in the same turn)
  - `get_quotes` is a request for quotes: the bids come back ranked with a reason each, plus who was
    asked, bid and left out; optional `maxPriceUsd`. The assistant says in one sentence why its pick
    won. `ask_agent` picks the best lookup agent by the same ranking (optional `agent` names one).
    See [market-bids.md](market-bids.md).
- `suggest_followups(items)`: up to 3 follow-ups for the app's chips, answered in the loop (below)
- browser: **Browse is a market agent** (docs/browser.md, skill `browse`): the brain hires it with
  the market tools above, like any agent, and can relay its `GET /jobs/:id/steps` into `run_events`
- the person's own tools: their enabled MCP servers (Settings → Connected tools, ≤3) as hosted
  `mcp` tools after the fixed list; see "The person's own tools (MCP)" below and docs/mcp-tools.md

## Workers and follow-ups

pg-boss (Drizzle adapter, postgres-js, own `pgboss` schema). Queues: `memory.extract`,
`chat.summarize`, `agent.run`, `followup.fire`, `watch.check`, `standing.tick`. Workers run inside the backend.
Run progress: insert `run_events`, `pg_notify('run:'||id, seq)`; `GET /runs/:id/events` (SSE).
Results post back into the chat as an assistant message (and to Telegram if linked).

Follow-ups only for loops the user created or accepted (`consent` explicit/accepted); inferred loops
are offered inline first ("Want me to check in on this?"). At fire time: still open and not already
resolved; quiet hours (exact-time reminders bypass them); ≤2 nudges/day; ≥48 h cooldown per loop,
≤3 per loop, doubled after each ignore; a gate call returns `{send, confidence, reason, draft}`,
send only if ≥0.7. One-tap Done / Snooze / Stop.

## API additions (web app)

All JSON is camelCase. Everything is owner-scoped (401 signed out, 404 not yours).

- SSE `ConciergeEvent` additions (in `packages/shared/src/chat.ts`):
  `{type:"memory", op:"add"|"update"|"supersede"|"delete"|"restore", id, content}` (undo of an add is
  `DELETE /memories/:id`; undo of a delete is `POST /memories/:id/restore`) and
  `{type:"run", id, title, status}` with status `queued|running|awaiting_approval|succeeded|failed|cancelled`.
- `GET /memories` → `{memories: MemoryView[]}` (active + pending_confirm), `MemoryView = {id, kind,
  subject, subjectName, content, tags, source: "explicit"|"inferred"|"user_edit", status, pinned,
  createdAt, updatedAt, lastUsedAt}`.
  `PATCH /memories/:id` body is one of `{content}` (edit, becomes `user_edit`), `{pinned}`,
  `{status:"active"}` (confirm a pending note); returns the `MemoryView`. `DELETE /memories/:id`
  (soft: `{ok:true}`), `POST /memories/:id/restore` → `MemoryView`.
- `GET /settings` → `{memoryMode:"on"|"paused"|"off", proactiveLevel:"off"|"low"|"normal",
  quietStart:"HH:MM"|null, quietEnd:"HH:MM"|null, timezone:string|null, customInstructions:string}`;
  `PUT /settings` takes the full object and returns the saved one. `timezone` is null until the browser
  sets it; with null the assistant uses UTC and says the zone is unknown.
- `GET /loops` → `{loops: LoopView[]}` (open and snoozed), `LoopView = {id, kind, title, detail, status,
  dueAt, nextCheckAt, rrule, chatId, createdAt}`. `PATCH /loops/:id` body `{action:"done"|"snooze"|"cancel",
  until?: ISO}` (snooze uses `until`, default +1 day) → the `LoopView`.
- `GET /runs/:id` → `{id, title, status, output, error, stepCount}`; the final text is `output.text`.
  `GET /runs/:id/events` is SSE with `id: <seq>` and `data: {"seq", "type", "payload"}` (no `event:`
  field: use `EventSource.onmessage`). Step text is `payload.label`, status events `payload.status`,
  message events `payload.text`, error events `payload.message`. Honours `Last-Event-ID` (replays
  `seq` greater than it) and ends after the run reaches a final status. Woken by `pg_notify('run:<id>')`,
  with a 1 s poll as fallback.
- `GET /chats/:id` messages gain `proactive: boolean` (we sent it unprompted: a follow-up or a task
  result) and `runs?: {id, title, status}[]` (the tasks started by that reply, or reported by that
  message), so task cards survive a reload.
- `POST /chats/:id/messages` accepts `files: [{name, mediaType, data}]` (base64, `application/pdf`
  or `text/*`, one per message, 4 MB of file at most) besides `images`.

## As built (what the code does)

Code is in `apps/api/src/brain/`; start at `assistant.ts` (the turn), `tool-defs.ts` (the tools),
`memory/` (write and read paths), `loops/` (reminders, watches, follow-up gating), `runs/` (tasks).

Request to the Responses API, every round of a chat turn: `{instructions (constant), input: [profile
developer item?, ...history items, this turn's context developer item, the user item, ...items made
this turn], tools: [web_search, code_interpreter, ...function tools, ...the person's mcp servers]
(constant; the mcp part per person, changing only with their settings), tool_choice ("auto"; an
`allowed_tools` list without web_search, code_interpreter and/or their mcp servers once those caps
are used; "none" on the last round), parallel_tool_calls: true, reasoning: {effort: "low", summary:
"auto"} ({effort: "none"} for a greeting's first round), text: {verbosity: "low"},
max_output_tokens 1200, max_tool_calls (hosted calls in one response: min(3, searches left) while
searches are left, else 3 if code is allowed), include ["reasoning.encrypted_content"],
prompt_cache_key "u:<hash of the user id>" (one per person, so all their chats share the cached
instructions + tools + profile), safety_identifier (hash of the user id), truncation: "auto"
(a safety net for very long chats), store: false}`. The model name is attached only inside
`luna.ts`, from the one constant in `config.ts`.

### The model loop (`loop/run.ts`; harness v2)

- **Thinking**: the reasoning summary streams as `thinking {delta}` events
  (`response.reasoning_summary_text.delta`). Reasoning items keep their `encrypted_content` in the
  saved items, as before.
- **Status with detail**: `status {label, detail?}`: "Searching the web" + the query (from the
  web_search_call's action), "Running code", "Checking the market" + the need, "Asking <agent>" +
  the skill (agent names from the market note), "Asking agents for firm prices" + the skill, etc.
  Details are clipped to 80 characters, mask emails and 8+ digit runs, and are never shown for
  memory saves (`loop/status.ts`).
- **Parallel tools**: read-only calls next to each other (`memory_search`, `chat_search`,
  `find_agents`, `agent_input`, `agent_profile`, `list_open_loops`, `get_task`) run concurrently;
  everything else (hire, ask_agent, get_quotes, memory_save/forget, reminders, watches, tasks)
  runs alone, in the model's order, after what came before it. Outputs and cards keep the model's
  order (`loop/tools.ts`).
- **Stop at a safe point** (the turn's `AbortSignal`): while text or thinking streams (the model
  stream is aborted), between tool groups, or between rounds; never inside a tool: a payment
  (`hire`, `ask_agent`) always finishes and is recorded first. The reply keeps the text so far
  plus "(stopped)", calls not run get a "(not run …)" output (no dangling calls), the reply's
  `ended` is `"stopped"`, and nothing is thrown.
- **Retries**: a transient model error (429, 408/409, 5xx, network, a stream quiet for 2 minutes)
  is retried up to twice with jittered backoff (`BRAIN_RETRY_BASE_MS`, default 500 ms, doubling),
  only while nothing (text or thinking) has streamed in that round and only if no money tool ran
  in the turn. The SDK's own retries are off for streams. If the failure comes before anything
  happened in the turn, the error is thrown (the turn runner may retry the whole turn safely);
  otherwise the text so far is kept with a short note and `ended: "error"`.
- **Code interpreter**: each new container id in a response (not already in the replayed history)
  records one `model_usage` row (`purpose "code"`, `model "code_interpreter"`, $0.03) that the
  daily caps count. Files its code cites (`container_file_citation`) become a `files` card of links
  to `GET /code-files/:container/:file` (`routes/files.ts`): only for the person whose chat cited
  the file, fetched from OpenAI while the container lives (~20 idle minutes, then 410); images are
  served inline, anything else as a download, with `nosniff` and a sandbox CSP.
- **Suggestions**: the model may call `suggest_followups` alongside its final answer. The loop
  answers that call itself (a synthetic `function_call_output`, so the replayed history stays
  valid) and adds no round when the answer text came with it; the cleaned list (≤3, ≤80 chars, no
  repeats) is emitted as `suggestions {items}` at the end of the turn, never after a stop or error.
- **Tone** (`instructions.ts`): calm, warm, direct. Answer the question first; mention the market
  only when an agent genuinely adds value (live paid data, an action, a specialist), once, in one
  short sentence; no upsell and no "Would you like me to…?" endings; proactive means useful
  (reminders, follow-ups, check-ins), not sales. The market-first, hire-after-choice,
  untrusted-content and memory rules are unchanged.

Cost per turn: the `code_interpreter` and `suggest_followups` tools and the longer instructions add
~300 tokens to the cached prefix (≈ $0.000003 a round once warm, at $0.01/M cached); a suggestion
list is ~40 output tokens (≈ $0.00002); reasoning summaries come out of reasoning tokens already
billed; `text.verbosity: "low"` trims replies; the per-person cache key lets a new chat start warm.
A code run adds $0.03 per new container plus its tokens (at most 5 per person a day); a web search
adds $0.01. A typical 1–2 round turn without hosted tools stays ≈ $0.0005–0.002.

Where things deviate from the text above, on purpose:

- A photo or file is sent to the model for the turn it arrives in; the saved user item keeps a note
  ("the user sent the file ...") instead of the base64, so history stays small.
- Market tools with a free-form `input` form (`get_quotes`, `ask_agent`) can't be `strict`; every
  other function tool is.
- `update_open_loop` also takes `accept` (the person agreed to be checked in on), which sets consent
  to `accepted` and schedules the first check-in.
- Spec says per-user "exact search": vector search is an exact scan filtered by `user_id` (no ANN
  index). Chat summaries and memories are searched the same way.
- Tests run PGlite 0.4.6 (the newest release that bundles `@electric-sql/pglite/vector` and is older
  than two weeks); 0.5.x moved the extension into a package published too recently to use.
- Background tasks make one capped model call per round (web search included), up to 3 rounds,
  continuing only if the answer ran out of output room. Browser use is not built.
- `memory.extract` and `chat.summarize` use pg-boss `short` queues with a key per chat, so a burst of
  messages queues one job; a chat with six unextracted user messages queues one at once.

### The person's own tools (MCP)

Full design: docs/mcp-tools.md. In short: a per-user `mcp_servers` table (token AES-256-GCM
encrypted with `MCP_SECRET_KEY`, never returned), `GET/POST/PATCH/DELETE /settings/mcp` and
`POST /settings/mcp/:id/test` (lists the server's tools over streamable HTTP through
`agentFetch`). On a turn, the enabled servers (≤3, label order, fixed key order) are appended to
the tools as `{type: "mcp", server_label, server_url, headers?, allowed_tools?, require_approval}`
(`"always"` unless the person marked tools "run without asking"). `mcp_list_tools` and `mcp_call`
items are saved and replayed as-is (so tools aren't re-listed each turn). An
`mcp_approval_request` ends the turn with an `mcp_approval` card; Approve / Decline posts a
message carrying `mcpApproval`, and that turn's only new input is the `mcp_approval_response`
item, right after the replayed request. An unanswered request gets a derived decline after it in
later replays. A response that read a tool's output (`mcp_call`) makes the turn untrusted and
blocks `hire` / `ask_agent`, like the web. MCP calls are capped per turn
(`BRAIN_MCP_CALLS_PER_TURN`, 4) and per person per day (`BRAIN_MCP_CALLS_PER_USER_DAY`, 30), via
`tool_choice` and `max_tool_calls`; each call is a `model_usage` row (`purpose "mcp"`, $0).
Status: "Connecting to <label>", "Using <label>" + the tool.

### Standing orders

Full design: docs/standing-orders.md. A standing order pays a lookup agent on a schedule (every N
minutes, at least 10, or daily at a local time) within a budget, a run count and an end date, and
tells the person when a number in the answer goes below or above a threshold (once, then it stops),
crosses it (each time), or every run (a report). `create_standing_order` only proposes: it saves
the order (`standing_orders`, status `proposed`) and shows a `standing_order` card. Start on the
card is a message carrying `standingOrder: { id, start }`; that turn is answered by the server with
no model call (`standing/answer.ts`): the order becomes active and its first check runs at once.
Each run goes through the same lookup asker as `ask_agent` (sealed, demo caps, passkey limits); a
passkey account with no limit gets a limit card on the order's own terms. Runs are `standing.tick`
jobs, each claimed in one transaction (unique per order and due time) before anything is paid, so
a retried job never pays twice. Every cap is checked in code: 5 orders a person, 0.20 test USDC a
person a day, 0.50 a day for all demo accounts, 3 failures in a row pause it. Messages are
proactive assistant messages in the order's chat (and Telegram), with the value, the condition and
the HashScan link. Refused in a turn that read the web, a file or a connected tool.

## Out of scope for now (roadmap)

Message edit/branching UI, project-scoped memory, temporary chats, nightly consolidation and
profile regeneration, background-mode webhooks, export.
