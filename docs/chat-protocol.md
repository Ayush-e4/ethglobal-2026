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

## Events (SSE `data:` JSON; each SSE message carries `id: <seq>`)

Existing: `text {delta}`, `card {card}`, `status {label}`, `memory {...}`, `run {...}`,
`done {messageId}`, `error {message}`. New:

| Event | Shape | When |
|---|---|---|
| `turn` | `{ id, state, position? }` | First event of every stream, and on every state change. `position` = place in the queue (1 = next). |
| `thinking` | `{ delta }` | Reasoning-summary text as the model writes it (Responses `reasoning.summary`). The app shows a one-line "Thinking: …". |
| `status` | `{ label, detail? }` | `detail` adds specifics, e.g. the web search query. |
| `suggestions` | `{ items: string[] }` | ≤3 short follow-ups the person might send next (each ≤80 chars), right before `done`. |

## HTTP

| Route | What |
|---|---|
| `POST /chats/:id/messages` `{ text, images?, files?, thumbs?, clientId? }` | Saves the user message, queues its turn, streams that turn's events (SSE). `clientId` (uuid from the client) makes a retried POST attach to the same turn instead of a second one. |
| `GET /chats/:id/turns` | `{ turns: [{ id, messageId, state, position?, lastSeq }] }`: queued, running, and those finished in the last 10 minutes. |
| `GET /chats/:id/turns/:turnId/events?after=N` | SSE: every logged event with `seq > N`, then live until the turn ends. `Last-Event-ID` works too. |
| `POST /chats/:id/turns/:turnId/stop` | Stops it (see above). `{ state }`. |

The event log lives in the API process (one backend process today), kept 10 minutes after a turn
ends, bounded in size; the saved reply in Postgres stays the source of truth.

## Ownership (Harness v2 build)

- Server turn runner, queue, log, resume, stop, idempotency, retries: `apps/api/src/brain/turns/*`,
  `apps/api/src/chats/routes.ts`, Telegram's chat entry.
- Model loop and Responses API features (thinking, search detail, parallel tools, verbosity,
  prompt cache key, code interpreter, suggestions, safe-point stopping via the turn's AbortSignal,
  tone): `apps/api/src/brain/{luna,assistant,tool-defs,tools-run,instructions,items,types,usage}.ts`.
- Web client (queue, resume, stop, thinking line, suggestions, streaming polish): `apps/web`.
- Shared event schema: `packages/shared/src/chat.ts`.
