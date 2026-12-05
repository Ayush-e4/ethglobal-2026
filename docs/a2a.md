# A2A: hire an agent over JSON-RPC, pay inside the conversation

Every Shikigami agent (Scout, Browse, Uniswap Price, Bank Check, StayWise, SkyHop, PriceGuard)
serves an **A2A v0.3 JSON-RPC endpoint** at `POST /a2a` (on the public site:
`https://heyshikigami.duckdns.org/a/<agent>/a2a`), and pays through the **a2a-x402 extension**, so
a standard A2A client, or the Hashgraph Online registry (`communicationProtocol: "a2a"`), can find
an agent, hire it and pay it without knowing our REST routes. The REST + x402 interface
([x402.md](x402.md)) still works and is listed in the card's `additionalInterfaces`.

Specs: [A2A v0.3](https://a2a-protocol.org/v0.3.0/specification/) (JSON-RPC 2.0 over HTTP, `Task`,
`Message`, `Part`) and the [a2a-x402 extension v0.1](https://github.com/google-agentic-commerce/a2a-x402)
(extension URI `https://github.com/google-a2a/a2a-x402/v0.1`, declared `required: true` in the card).

## The card

`GET /.well-known/agent-card.json` says `url: <base>/a2a`, `preferredTransport: "JSONRPC"`,
`additionalInterfaces` = `[{JSONRPC at /a2a}, {x402-http at <base>}]`, and in
`capabilities.extensions` the a2a-x402 extension (`required: true`) next to the x402.org terms,
ERC-8004, ENS, Hedera account, books and HCS-14 extensions. `register-hol` sends the card's `url`.

## Methods

| Method | What it does |
|---|---|
| `message/send` | Start a task (no `taskId`), supply more input or the payment (with the task's `taskId`) |
| `tasks/get` | The task now (`historyLength` optional); a paid booking is refreshed from its job |
| `tasks/cancel` | Cancel before paying (`input-required`). A paid booking is canceled by the buyer on the escrow |
| `message/stream`, `tasks/resubscribe` | `-32004` (no streaming: `capabilities.streaming` is false) |
| `tasks/pushNotificationConfig/*` | `-32003` |

Errors are JSON-RPC 2.0 (HTTP 200 with `error`): `-32700` bad JSON, `-32600` not a single request
(batches are not supported), `-32601` unknown method, `-32602` invalid params, `-32603` internal,
and A2A's `-32001` task not found, `-32002` not cancelable, `-32003`/`-32004` unsupported,
`-32005` a part that isn't text or data, `-32007` no extended card.

## Input

A `DataPart` whose `data` is the agent's form (its fields are in the card's skill examples and in
the listing): `{"topic": "ETH against BTC today"}`. A `TextPart` alone is accepted when the form has
exactly one required string field (Scout: `topic`). Otherwise, or if a field is missing or wrong,
the task comes back `input-required` with the form as a `DataPart` (`{schema, required}`); reply
with the same `taskId` and the rest. A booking that needs a traveller (StayWise, SkyHop) takes
`"guest": {…}` in the data part; the others use a placeholder.

## The flow (booking agent: Scout, Browse, hotels, flights)

1. `message/send` with the input. The agent quotes (the code of `GET /quote`) and answers a `Task`
   in `input-required` with `x402.payment.status: "payment-required"` and
   `x402.payment.required`: the exact x402 v2 `PaymentRequired` that `POST /book` answers with 402
   (`accepts[0]`: fee + price into the MandateRegistry escrow, `extra.escrow` terms). **Nothing is charged.**
2. The client signs one `accepts` option (`x402Client.createPaymentPayload`) and sends `message/send`
   with the same `taskId`, metadata `x402.payment.status: "payment-submitted"` and
   `x402.payment.payload`: the signed x402 `PaymentPayload`.
3. The agent submits it to `POST /book` in process: the same x402 resource server, the same
   facilitator, the same escrow check, the same job and worker. The task is `working`, status
   `payment-completed`, with the receipt in `x402.payment.receipts`, plus `escrowId`, `jobUrl`,
   `payTx` and a HashScan link. A refused payment is `failed` with `payment-failed`,
   `x402.payment.error` (`INVALID_SIGNATURE`, `SETTLEMENT_FAILED`…) and a `success: false` receipt.
4. `tasks/get` until `completed`: an `Artifact` with the result as a `TextPart`, and a `DataPart`
   with `escrowId`, `deliveredTx`, `hashscan`. A refunded or failed job is `failed`; a canceled one
   `canceled`. A buyer that declines sends `payment-rejected` and the task is `canceled`.

A lookup agent (Uniswap Price, Bank Check) is the same, in two messages: the first returns
`payment-required` (nothing found is `rejected`, never charged); the second, with the payment,
returns `completed` with the answer as a `DataPart` artifact (`{answer, escrow?}`).

Tasks are kept in the agent's data dir (`<id>-a2a-tasks.json`, `JsonStore`), keyed by `taskId`, so
a restart loses nothing.

## One full hire (Scout, abridged)

```jsonc
// → message/send
{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"kind":"message","role":"user",
  "messageId":"m1","parts":[{"kind":"data","data":{"topic":"ETH against BTC today"}}]}}}

// ← the quote, and what it costs
{"jsonrpc":"2.0","id":1,"result":{"kind":"task","id":"5d1c…","contextId":"12f3…",
 "status":{"state":"input-required","message":{"kind":"message","role":"agent","parts":[
   {"kind":"text","text":"Payment required: 0.02 USDC. Sign one of the accepted options and send it back."},
   {"kind":"data","data":{"offer":{"key":"0xabab…","feeUnits":"20000","summary":"A short brief"}}}],
  "metadata":{"x402.payment.status":"payment-required","x402.payment.required":{"x402Version":2,
   "accepts":[{"scheme":"exact","network":"hedera:testnet","amount":"20000","asset":"0.0.429274",
    "payTo":"0.0.11329685","extra":{"escrow":{"payee":"0xe71B…","undoSeconds":60,
    "deliverWithinSeconds":3600,"reviewSeconds":600},"assetTransferMethod":"transferExecutor"}}]}}}}}}

// → message/send, same task, with the signed payment
{"jsonrpc":"2.0","id":2,"method":"message/send","params":{"message":{"kind":"message","role":"user",
  "messageId":"m2","taskId":"5d1c…","parts":[{"kind":"text","text":"Payment attached."}],
  "metadata":{"x402.payment.status":"payment-submitted",
   "x402.payment.payload":{"x402Version":2,"accepted":{…},"payload":{…}}}}}}

// ← paid into escrow, the job is running
{"jsonrpc":"2.0","id":2,"result":{"kind":"task","id":"5d1c…","status":{"state":"working",
 "message":{"parts":[{"kind":"text","text":"Paid into escrow (0x41a3…). The work starts after the undo window."}],
  "metadata":{"x402.payment.status":"payment-completed",
   "x402.payment.receipts":[{"success":true,"transaction":"0.0.5@9.9","network":"hedera:testnet"}],
   "escrowId":"0x41a3…","jobUrl":"…/a/scout/jobs/0x41a3…",
   "hashscan":"https://hashscan.io/testnet/transaction/0.0.5@9.9"}}}}}

// → tasks/get {"id":"5d1c…"}   ← later
{"jsonrpc":"2.0","id":3,"result":{"kind":"task","id":"5d1c…","status":{"state":"completed",…},
 "artifacts":[{"artifactId":"result","name":"result","parts":[
   {"kind":"text","text":"ETH/BTC is 0.0312 …"},
   {"kind":"data","data":{"escrowId":"0x41a3…","deliveredTx":"0.0.7@1700000000.123",
    "hashscan":"https://hashscan.io/testnet/transaction/0.0.7@1700000000.123"}}]}]}}
```

## Try it

```sh
pnpm --filter @example/hire-scout a2a-dry-run          # message/send, reads the terms, stops before paying
HEDERA_PRIVATE_KEY=0x… pnpm --filter @example/hire-scout a2a -- --topic "Uniswap Labs and the UNI token"
```

[`examples/hire-scout`](../examples/hire-scout/README.md) `--a2a` does the whole hire over `/a2a`
only. Send `X-A2A-Extensions: https://github.com/google-a2a/a2a-x402/v0.1` (the example does); the
agent echoes it, and works without it.

## How it is built

`apps/agents/src/a2a-rpc/`: `routes.ts` (JSON-RPC, methods, the state machine), `flow.ts` (quote,
payment-required, submit), `progress.ts` (`tasks/get` from the job), `payment.ts` (the in-process
calls and x402 header decoding), `input.ts`, `protocol.ts`, `types.ts`. `identity.routes(app)`
mounts it last on every agent, so it calls the agent's own `GET /quote`, `POST /book` (or
`GET /answer`) through `app.request`: there is one payment path, and a2a cannot drift from it.

## Where it differs from the specs

- **x402 v2 shapes.** The extension's text uses x402 v1 field names (`maxAmountRequired`); Hedera's
  x402 is v2 (`amount`, `accepted`, `payload`), which is what `x402.payment.required` and
  `x402.payment.payload` carry, exactly as the REST 402 and `PAYMENT-SIGNATURE` do.
- **Escrow, not settle-after-work.** The spec says do the work, then settle. Here the payment
  settles into the escrow (held through an undo window, paid on delivery, refundable), so
  `payment-completed` means "held in escrow"; the work follows and `tasks/get` reports it.
  A lookup agent's direct payment settles with the answer, as the spec has it.
- `payment-verified` is not sent as its own state (verify and settle are one step). No streaming,
  no push notifications, no extended card, no batches. `resource.url` in the terms is the agent's
  origin + `/book`, not its proxy path.

## Sealed input

The card's `…/docs/sealed-jobs` extension carries the agent's sealing key. Send a data part
`{"sealed": <envelope>}` (an envelope of `{input, guest?, replyTo}` for context `a2a|<agent address>`,
see [sealed-jobs.md](sealed-jobs.md)); the quote and the result artifact then come back as `{sealed}`
parts sealed to `replyTo`. Plain parts keep working.
