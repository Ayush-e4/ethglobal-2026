# The person's own tools (MCP)

Claude uses our market over MCP (the connector, `apps/api/src/mcp`). This is the other direction:
**our assistant uses any MCP server the person connects**. It rides on the Responses API's hosted
remote MCP tool (`{ type: "mcp", server_label, server_url, headers?, allowed_tools?,
require_approval }`): OpenAI's servers call the MCP server; we never run the person's tools
ourselves, except to list them when the person presses "Test connection".

## In the app

Settings → **Connected tools (MCP)**: add a server (a name, its https address, an optional token),
test it (lists its tools), turn it on (at most 3 at a time, 10 saved), and mark tools that **can
run without asking**. Every other tool asks first: the chat shows an approval card with the
server, the tool and its arguments, and **Approve / Decline**.

## Data

`mcp_servers` (migration `0030_mcp_servers`, `apps/api/src/db/mcp-schema.ts`): `id`, `user_id`
(cascade), `label` (`^[a-z0-9_]{1,32}$`, unique per person: the `server_label` the model sees),
`url` (https, public), `token_enc` (the auth header value, encrypted), `enabled`,
`allowed_tools text[]` (null: all), `auto_tools text[]` (may run without asking), `tools jsonb`
(the last test's `{name, description, readOnly}` list, for the settings page), `checked_at`,
`created_at`, `updated_at`.

**Token at rest** (`brain/mcp/secret.ts`): AES-256-GCM, 12-byte random IV, key =
HKDF-SHA256(`MCP_SECRET_KEY`), AAD = `mcp:<userId>:<rowId>` (a ciphertext can't be moved to
another row or person). Stored as `v1:<iv>:<ciphertext+tag>` (base64url). Never returned by the
API (only `hasToken`), never logged. Without `MCP_SECRET_KEY` (or under 32 characters) a token
can't be saved (503) and a server that has one is left off the person's requests. Rotating the
key makes saved tokens unreadable: people enter them again ("The saved token can't be read").
A pasted token is sent as `Authorization: Bearer <token>` unless it already starts with a scheme
(`Bearer`, `Basic`, `Token`).

## API (owner only: 401 signed out, 404 not theirs)

| Route | What |
|---|---|
| `GET /settings/mcp` | `{ servers: ServerView[], canStoreTokens, maxEnabled }` |
| `POST /settings/mcp` `{ label, url, token?, allowedTools? }` | 201 `ServerView` (created off). 400 `bad_url` with a message, 409 `label_taken` / `too_many`, 503 `no_key`. |
| `PATCH /settings/mcp/:id` `{ label?, url?, token? (null removes), enabled?, allowedTools?, autoTools? }` | `ServerView`. 409 `too_many_enabled`. A new url clears the tested tools. |
| `DELETE /settings/mcp/:id` | `{ ok: true }` |
| `POST /settings/mcp/:id/test` | `{ ok: true, server }` with `server.tools`, or `{ ok: false, message }`. 10 a minute per person. |

`ServerView = { id, label, url, hasToken, enabled, allowedTools, autoTools, tools, checkedAt,
createdAt }`.

**Addresses** (`brain/mcp/url.ts`): https only; no credentials in the URL; IP literals checked
with `net/ip-policy.ts` (private, loopback, link-local, CGNAT, metadata, v4-mapped, NAT64, 6to4
refused); names like `localhost`, `*.local`, `*.internal` or without a dot refused; other names
are resolved and refused if any address is blocked or none resolves. Checked on every save.

**Test connection** (`brain/mcp/probe.ts`): MCP over streamable HTTP, from our API: `initialize`
(protocol `2025-06-18`) → `notifications/initialized` → `tools/list` (up to 5 pages, 100 tools),
JSON or SSE answers, `Mcp-Session-Id` and `MCP-Protocol-Version` carried. Every request goes
through `agentFetch` with `allowLocal: false` (https, public addresses checked at connect time, no
redirects, 512 KB cap), 8 s for the whole test. The token goes only to that server.

## On the person's turns

`brain/mcp/tools.ts` → `personTools`: their enabled servers, ≤3, ordered by label, each as

```json
{ "type": "mcp", "server_label": "wiki", "server_url": "https://…", "headers": { "Authorization": "Bearer …" },
  "allowed_tools": ["a", "b"], "require_approval": "always" | "never" | { "never": { "tool_names": ["a"] } } }
```

with keys in a fixed order and lists sorted, appended **after** the fixed tool list. So the tool
list stays byte-identical across a person's turns (prompt cache) and only changes when they edit
their settings; it differs per person, which the per-person `prompt_cache_key` already expects.
`require_approval` is `"always"` unless the person marked tools "run without asking" (`never`
filter by name; `"never"` when every allowed tool is marked). Not sent: `server_description`,
`authorization` (we use `headers`).

Stream events: `response.output_item.added` with an `mcp_list_tools` item → status "Connecting to
<label>"; with an `mcp_call` → status "Using <label>" + the tool as `detail`.

### Approvals (one turn asks, the next answers)

1. The model returns `mcp_approval_request` items (the response is complete; it waits). The loop
   (`loop/mcp.ts`) turns each into an `mcp_approval` card (`{ requestId, server, tool, arguments }`,
   arguments compacted and clipped to 600 chars) and **ends the turn**. Function calls in the same
   response are answered "(not run)". If the model wrote nothing, the reply says "To go on I need
   your OK to run <tool> on <server>." (shown and saved as the message text, not as a model item).
   The saved assistant items keep `mcp_list_tools` and the request.
2. Approve / Decline posts `POST /chats/:id/messages { text: "", mcpApproval: { requestId, approve },
   clientId }`. The route (`brain/mcp/approvals.ts`) accepts it only while the request is in the
   chat's **latest** message and its server is still on; the message's words are ours ("Yes, run
   search on wiki." / "No, don't run …"). Two quick taps: the second gets 409 `approval_expired`
   (an in-process hold while the first is saved); a retried POST with the same `clientId` still
   attaches to its turn.
3. That turn runs through the normal queue (resume, Stop, Telegram's queue). Its input is
   `[profile?, …history (ending with the request), { type: "mcp_approval_response",
   approval_request_id, approve }]`: no context note and no user message after the answer, the
   shape verified live. The answer item is saved as the user message's item, so later replays
   carry request → answer.
4. A request never answered (the person wrote something else) gets a synthetic
   `{ type: "mcp_approval_response", approve: false, reason }` **right after it** in every later
   request (`settleApprovals`, derived, never saved, so the replay stays byte-identical). Several
   requests in one reply: answering one declines the others this way.

Why not continue the same turn: the turn would hold the chat's queue (and a model round's
connection) while the person decides; ending the turn and answering with the next one reuses
everything the turn runner already does, works after a reload or from another device, and is
exactly the stateless request/answer pair the API accepts with `store: false`.

Telegram: the card becomes "To go on, it needs your OK to run … Approve or decline it in
Shikigami." with an "Open in Shikigami" button; a reply with this card isn't mirrored there.

### Replay with `store: false`

Verified live (gpt-6-luna, store:false): replaying `mcp_list_tools` + `mcp_call` items means the
next turn doesn't list tools again; the request → answer pair works statelessly. So
`message_items` keeps these items as the model made them, and `history.ts` replays them as-is
(no freshness filter, unlike code interpreter calls).

### Safety

- A response with an `mcp_call` marks the turn `untrusted` and `readWeb`: `hire` / `ask_agent`
  answer "Not done: this reply read the web, a file or a connected tool…", and `memory_save`
  saves as pending. The instructions add connected tools (their output, names and descriptions)
  to the untrusted list and say never to hire in a reply that used one. An `mcp_list_tools` item
  alone doesn't mark the turn: every new chat lists its servers' tools in its first round and
  replays the list after, so marking only that turn would block every first-turn lookup agent
  while protecting nothing the later turns don't also read.
- Tool names/descriptions in Settings and arguments in the card are rendered as plain text.

### Caps and usage

- Per turn: `BRAIN_MCP_CALLS_PER_TURN` (default 4). Per person per day: `BRAIN_MCP_CALLS_PER_USER_DAY`
  (default 30). Once either is used up, `tool_choice` becomes an `allowed_tools` list without the
  `{ type: "mcp", server_label }` entries (the tool list itself never changes).
- `max_tool_calls` (all hosted calls in one response) is the smallest of min(3, searches left)
  and min(3, MCP calls left this turn) when those apply, else 3 for code.
- Each `mcp_call` records a `model_usage` row (`purpose "mcp"`, `model "mcp:<label>"`, $0: the
  calls are free; their tokens are in the chat rows). The daily cap counts these rows.

## Production

- Set **`MCP_SECRET_KEY`** (≥32 chars, e.g. `openssl rand -base64 32`) on the backend; passed
  through `docker-compose.prod.yml`. Keep it stable.
- Optional: `BRAIN_MCP_CALLS_PER_TURN`, `BRAIN_MCP_CALLS_PER_USER_DAY`.
- Migration `0030_mcp_servers` runs with the others at start.

## Open questions (to check live)

- The `require_approval: { never: { tool_names } }` filter: that unlisted tools still ask
  (OpenAI's docs use this form; not yet seen with gpt-6-luna).
- The synthetic decline for an unanswered request followed by a new user message.
- Whether `max_tool_calls` counts MCP calls (if not, a turn can exceed the per-turn cap by what
  one response runs; the next round drops the servers anyway, and the daily cap holds).
- History that mentions a server the person later removed or renamed (its `mcp_list_tools` /
  `mcp_call` items are still replayed); and a stale `mcp_list_tools` after they change
  `allowed_tools` (the tool's own `allowed_tools` should still filter).

## Files

`apps/api/src/brain/mcp/` (`secret`, `url`, `store`, `tools`, `probe`, `routes`, `items`,
`approvals`, `types`), `brain/loop/mcp.ts`, `brain/loop/run.ts`, `brain/assistant.ts`,
`chats/routes.ts`, `packages/shared/src/mcp.ts`, web: `components/settings/McpServers.tsx`,
`McpServerRow.tsx`, `components/chat/McpApprovalCard.tsx`, `lib/mcp.ts`. Tests:
`brain/mcp/{units,routes,turn}.test.ts`, `apps/web/src/lib/mcp.test.ts`.
