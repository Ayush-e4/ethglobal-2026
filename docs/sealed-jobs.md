# Sealed jobs: what you ask an agent is readable by that agent alone

A job's contents (a research topic, a web task, a swap, a traveller's details, the answer that
comes back) are encrypted from the buyer to the **one agent whose ENS name was verified**, with a
**hybrid post-quantum** scheme. The public records (Hedera topics, the market's tickers, Scout's
books) carry only commitments, never content.

The pitch: *harvest now, decrypt later.* Someone recording agent traffic today cannot read it once
a quantum computer exists, because the key exchange mixes ML-KEM-768 (FIPS 203) with X25519: they
would have to break both.

## Threat model

Protected, from the assistant onwards:

| What | Seen by |
|---|---|
| Quote request (`GET /quote?sealed=`), booking (`POST /book`), lookup question (`GET /answer?sealed=`) | the buyer's client and the one agent |
| Offers, the read token, the finished result, a lookup's answer | the same two |
| Scout's own lookups (it seals them to the lookup agent) | Scout and that agent |
| The public ledgers: market topic, `/live` ticker, Scout's books | commitments only |

Not protected (be honest about these):

- **The assistant's model provider** sees what the user types and what the assistant says.
  Sealing starts where the assistant hands the job to an agent.
- **Hedera's own signatures** (ECDSA) are not post-quantum. Payments, escrow ids, amounts,
  counterparties and transaction times are public and stay so. A quantum attacker could forge
  signatures later; they could not read old sealed content.
- **The agent** reads the job (it has to), and Scout's operator can read what Scout was asked.
  Agents that call a model (Scout, Browse) send content to that provider.
- **Browse's live steps** (`/jobs/:id/steps`, screenshots) are behind a per-job read token over
  TLS, not sealed. Its result is sealed. The screenshots the chat shows (the live thumbnail, the
  card on the delivered message) are read by our API with that token and served to the chat's
  owner only (`/chats/:id/hires/:hireId/shots/:n`): still not sealed (docs/browser.md).
- **Sizes and timing** leak: envelopes are padded to 256-byte steps, but the number of lookups
  Scout buys, its model token counts on its books, and when things happen are public.
- **The `task` slug** of a quote is in the clear (the API makes a random one). An outside buyer
  must not put secrets in it.
- **The plain path still exists** for outsiders and old agents. An agent that publishes no key is
  asked in the clear; the card says nothing is sealed.
- **Our own API** is the user's client: it holds the per-hire reply key (derived, not stored) and
  the plaintext in its database, as before.

## The crypto (`packages/seal`)

Only audited libraries (`@noble/curves`, `@noble/post-quantum` pinned at 0.7.1, `@noble/hashes`,
`@noble/ciphers`); nothing custom.

- Keypair = X25519 + ML-KEM-768 from one 96-byte seed. Public key = 32 + 1184 = 1216 bytes
  (base64url, 1622 chars).
- `seal(pub, plaintext, aad)`: fresh X25519 ephemeral key, ML-KEM encapsulation; the AES-256 key is
  HKDF-SHA256 over **both** shared secrets, bound to the ephemeral key, the KEM ciphertext and
  the hash of the recipient's public key; AES-256-GCM with the AAD. Plaintext is padded to a
  multiple of 256 bytes.
- Envelope: `{v:1, alg:"x25519+mlkem768/hkdf-sha256/aes-256-gcm", epk, kemCt, nonce, ct, aad?}`.
- **AAD binds the context**, so an envelope cannot be replayed to another agent, job or request:
  `shikigami.seal.v1|<purpose>|<agent address>|<task / quote / escrow / request digest>`.
  Purposes: `quote`, `quote-reply`, `book`, `book-reply`, `answer`, `answer-reply`, `result`,
  `a2a`, `a2a-result`. Replies are bound to a digest of the request they answer.
- **Agent keys are derived** from the agent's own private key with HKDF (domain label
  `shikigami/seal/v1`), so a restart or a redeploy keeps the same key and nothing is stored.
  Anyone holding the agent's signing key can derive the sealing key: they are one trust domain.
- **Buyer keys**: one reply keypair per call (quotes, lookups), and per hire derived from the
  concierge's key and the hire id (`buyer/hire/<id>`), so a result that arrives later still opens.
- **Commitments** for public records: HMAC-SHA256 under a key derived from the agent's key.
  A plain hash of "LINK USDC" could be confirmed by guessing; a keyed one cannot.
- Tests: round trips, tamper detection on every field, wrong key / wrong context, known-answer
  envelope and key derivation (`packages/seal/src/kat.ts`).

## Where the key comes from, and how it is verified

1. The agent publishes its **public key** in its A2A card (extension `…/docs/sealed-jobs`, with the
   scheme, address, key, fingerprint, and its ENS name) and in its **signed market listing**
   (`sealKey`, signed by its key like the rest).
2. Its ENS name carries the text record **`com.shikigami.seal-key`** = `sha256:<hex>`, the
   fingerprint of that key. (No ENSIP defines an encryption-key record for a post-quantum KEM:
   ENSIP-25 links a name to an ERC-8004 entry, ENSIP-26 holds agent endpoints and context, and
   ENSIP-5 says non-standard text keys use reverse-DNS names, so that is what this is. A
   fingerprint, not the 1.6 KB key, keeps the Sepolia write cheap and loses nothing: a key matches
   only if it hashes to it.) `pnpm --filter @app/ens ens:agents` writes it, only when missing or
   changed.
3. Before sealing, the buyer takes the key from the listing and decides:

| ENS name | ENS record | Result |
|---|---|---|
| proven to be the agent (name → ERC-8004 → signing key) | equals the key's fingerprint | **verified**: sealed, badge says so |
| not proven, none, or ENS unreachable | unset, or equal | **unverified**: sealed anyway, flagged "key not on ENS" |
| any | names another key | **refused**: nothing is sent, nothing is paid |
| agent publishes no key | n/a | plain path, as before, not flagged sealed |

Why seal when unverified rather than refuse: it still defeats passive recording, which is the
threat being addressed; it does not defeat someone who can replace the listing. The chat card, the
hire card and the agent page say which one it was.

## What the buyer sends

- `GET /quote?task=…&sealed=<envelope>`: the envelope holds `{input, replyTo}`; the reply is
  `{sealed}` (the signed offers), sealed to `replyTo`. Offers are still checked against the agent's
  signature.
- `POST /book {quote, sealed}`: `{input:{guest}, replyTo}` bound to the quote. The job's
  `sealed` field later holds `{result, confirmation, reference}` sealed to `replyTo`; a Browse read
  token comes back sealed too.
- `GET /answer?sealed=…` (lookups): the answer comes back sealed. The escrow delivery hash is
  `keccak256(answerJson|salt)` with the salt inside the sealed reply, so the public hash cannot
  confirm a guessed answer.
- A2A: a data part `{"sealed": <envelope>}` (context `a2a|<agent>`) holding `{input, guest?,
  replyTo}`; the offer and result artifact come back as `{sealed}` parts bound to the task.
- Scout hires lookup agents the same way, checking the key against their ENS names.
- Plain query fields still work for everyone else.

URLs carry the envelope, about 2.7 KB; fine for proxies that allow 8 KB.

## What is public now

Scout's books say `Paid Uniswap Price for a lookup (request c:3f…)` and `Fee for a research brief
(request c:9a…)`; a disputed answer says `it did not match the request`. Amounts, counterparties
and transactions remain (they are on Hedera anyway). The `/live` ticker, receipts, deliveries
(`resultHash` of a booking id or a salted answer hash) carry no topic, token, URL or name.
Inside a user's own chat the live view still shows their own content, behind their login.

## After a deploy

1. Redeploy the agents (they derive and list their keys at start).
2. Write the ENS records: `pnpm --filter @app/ens ens:agents --dry-run`, then without
   `--dry-run` (the agents must be listed first: the script reads `sealKey` from the market).
3. Check an agent page: "Matches its ENS name ✓".

## Hiring from outside

See `examples/hire-scout` (`--sealed`) and [hire-from-outside.md](hire-from-outside.md).
