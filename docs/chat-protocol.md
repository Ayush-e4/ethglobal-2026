# Chat protocol: turns, queues, resume, stop (harness v2)

How a chat reply runs on the server and reaches every client (web, Telegram, MCP). Built for the
Agentic Markets round; replaces "one POST = one reply that can't be followed after a reload".

## Turns

A **turn** is one reply to one user message. Every chat has **at most one running turn**; more
messages wait in that chat's **queue**, in order (web and Telegram share it). A turn runs on the
server to the end (or until stopped) whether or not anyone is watching; its events go to an
**event log** (per turn, numbered `seq` from 1) that any client can **resume** from.

States: `queued` → `running` → `done` | `stopped` | `error`.

Stopping: a queued turn is dropped (its user message stays, marked "not answered"). A running turn
stops at the next **safe point**: while text or thinking streams, or between model rounds; never
in the middle of a tool that moves money (`hire`, `ask_agent`): that tool finishes first, then the
turn stops. What was written so far is saved, with "(stopped)".

What each ending saves, and the stream's last events:

| Ending | Saved assistant message | Last events |
|---|---|---|
| done | the reply | `done {messageId}`, `turn {done}` |
| stopped while queued | "Not answered (stopped)." | `text` (that note), `done`, `turn {stopped}` |
| stopped while running | what was written (and its cards: a paid hire's card is kept), then "(stopped)" | `done`, `turn {stopped}` |
| error | "Sorry, something went wrong. Please try again." | `error {message}`, `turn {error}` |

A reader leaving (closed tab, locked phone, lost signal) never stops a turn: only
`POST …/stop` does. An error in one turn never holds up the chat: the next queued turn starts.

Saved order: a reply is saved right after the message it answers when later messages are already
waiting, so the chat (and the model's replay of it) reads question, answer, question, answer.

## Events (SSE `data:` JSON; each SSE message carries `id: <seq>`)

Every message has `id: <seq>` except keep-alives (`event: ping`, `data: {}`, every 10 s), which
carry no id. A stream from the start (`POST`, or `after=0`) opens with the turn's first `turn`
event (seq 1). A **resume** (`after=N`, N > 0) opens with the `turn` event the client had at seq
N, sent again with `id: N` (so the cursor doesn't move), then every event with `seq > N`. The
stream ends after the turn's final `turn` event.

Existing: `text {delta}`, `card {card}`, `status {label}`, `memory {...}`, `run {...}`,
`done {messageId}`, `error {message}`. New:

| Event | Shape | When |
|---|---|---|
| `turn` | `{ id, state, position? }` | First event of every stream, and on every state change (and when a queued turn's place changes). `position` = place in the queue (1 = next). |
| `thinking` | `{ delta }` | Reasoning-summary text as the model writes it (Responses `reasoning.summary`). The app shows a one-line "Thinking: …". |
| `status` | `{ label, detail? }` | `detail` adds specifics, e.g. the web search query. |
| `suggestions` | `{ items: string[] }` | ≤3 short follow-ups the person might send next (each ≤80 chars), right before `done`. |

## HTTP

| Route | What |
|---|---|
| `POST /chats/:id/messages` `{ text, images?, files?, thumbs?, clientId?, mcpApproval? }` | Saves the user message, queues its turn, streams that turn's events (SSE). `clientId` (uuid from the client) makes a retried POST (same chat, while the turn is kept: up to 10 minutes after it ends) attach to the same turn instead of a second one: no second message is saved, and the body is ignored. The POST honours `Last-Event-ID` / `?after=N` like a resume. `mcpApproval: { requestId, approve }` answers an `mcp_approval` card (docs/mcp-tools.md): only while that reply is the chat's latest message (else 409 `approval_expired`); the server writes the message's words. |
| `GET /chats/:id/turns` | `{ turns: [{ id, messageId, state, position?, lastSeq }] }`: queued, running, and those finished in the last 10 minutes, oldest first. |
| `GET /chats/:id/turns/:turnId/events?after=N` | SSE: every logged event with `seq > N`, then live until the turn ends. `Last-Event-ID` works too (the later of the two wins). 404 once the turn is gone: read `GET /chats/:id`. |
| `POST /chats/:id/turns/:turnId/stop` | Stops it (see above). `{ state }`: `stopped`; or `running` when it is finishing a payment (it waits up to 3 s), and the stream says when it has stopped. A finished turn answers its final state. |

All of them: the signed-in owner of the chat only (401 signed out, 404 not theirs or no such
turn). Over 60 s after the message was sent, a reply that ends with nobody following it (no open
stream) gets the Telegram "your answer is ready" nudge, unless it was shown in Telegram anyway.

The event log lives in the API process (one backend process today), kept 10 minutes after a turn
ends, bounded in size; the saved reply in Postgres stays the source of truth. Bounds: 10,000 events
or 2 MB per turn (past them the oldest events go, never `turn` events: a jump in `id` means some
were dropped, so read the saved chat), and at most 500 finished turns (64 MB) kept across chats.

**Queue**: in process too, behind a small interface (`ChatQueue`, `apps/api/src/brain/turns/
queue.ts`) that could sit on pg-boss or a Postgres advisory lock per chat if the API ever runs as
several processes. A restart loses queued and running turns and their logs: their user messages
stay in Postgres, unanswered (the app shows them so; send again). Telegram shares each chat's
queue: a message sent there while a reply runs is answered after it ("Got it: I'll answer that
right after the reply I'm on.").

## Ownership (Harness v2 build)

- Server turn runner, queue, log, resume, stop, idempotency, retries: `apps/api/src/brain/turns/*`,
  `apps/api/src/chats/routes.ts`, Telegram's chat entry (`apps/api/src/alerts/telegram-chat.ts`).
  The runner calls the concierge with the turn's `signal` (fired only by stop) and saves what it
  returns; if it throws after a stop, the runner saves the text and cards it streamed, then
  "(stopped)".
- Model loop and Responses API features (thinking, search detail, parallel tools, verbosity,
  prompt cache key, code interpreter, suggestions, safe-point stopping via the turn's AbortSignal,
  tone): `apps/api/src/brain/{luna,assistant,tool-defs,tools-run,instructions,items,types,usage}.ts`.
  A queued message is saved before its turn runs, so a turn replays the chat only up to its own
  message (`input.messageId`), not the later ones waiting behind it.
- Web client (queue, resume, stop, thinking line, suggestions, streaming polish): `apps/web`.
- Shared event schema: `packages/shared/src/chat.ts`.
