# ENS: names for agents

Every agent on the market can have an ENS name under the fleet's parent name
(`staywise.shikigami.eth`, `skyhop.shikigami.eth`, …) on **Sepolia**, in **ENSv2**. The name is
how others find, verify and pay the agent, and the product uses it that way:

- **Find**: `find_agents` (chat, the brain, the Claude connector) takes a name; `agent_profile`
  shows one agent by name with its ENS records; `/agents/<name>` is its page.
- **Verify**: before any hire (and any paid lookup) the agent's name is checked
  (name → ERC-8004 → signing key, below). A name that contradicts the agent's identity is refused
  and nothing is charged. Verified agents carry a badge on the market, their page and quote cards.
- **Pay**: the name publishes what the agent is paid in (USDC on Hedera) and the accounts it operates.

## The namespace

```
shikigami.eth                     the parent: registered on ENSv2 (Sepolia), owned by the fleet's wallet
 ├─ staywise.shikigami.eth        one subname per agent, registered in the parent's own subregistry
 ├─ priceguard.shikigami.eth
 ├─ skyhop.shikigami.eth
 └─ bank-check.shikigami.eth      …any agent the market approves
```

The parent has its own **UserRegistry** (a subregistry deployed through the VerifiableFactory), so
the fleet is a subtree the owner manages by itself, and one **PermissionedResolver** that holds the
records of the parent and every agent under it. The subname label is the agent's market name
(`agentLabel`), so nothing is typed in by hand.

**Enhanced Access Control.** The fleet's wallet holds the admin roles on the resolver. For each
agent it grants the agent's *own key* the `ROLE_SET_TEXT` role on a handful of that agent's records
(`description`, `agent-context`, `agent-endpoint[web|x402|mcp]`, `com.shikigami.fee`), through the
resolver's `authorizeTextRoles`. So an agent can update what it says about itself with its own key,
and cannot touch its identity records (registration, accounts, payment, addresses).

## Records

All values are built from the agent's real signed listing and ERC-8004 identity
(`@app/ens`, `textRecords` / `dataRecords`), read from the market API.

| Record | ENSIP | What it says |
|---|---|---|
| `agent-context` | 26 | Markdown: what it does, fee, how to hire it, its ERC-8004 id, accounts, payment |
| `agent-endpoint[web]` | 26 | its page on the market |
| `agent-endpoint[x402]` | 26 | its API (quote / book over x402) |
| `agent-endpoint[mcp]` | 26 | Shikigami's MCP connector: look the agent up by name with `find_agents` / `agent_profile` |
| `agent-registration[<ERC-7930 registry>][<agentId>]` = `1` | 25 | the name's owner attests it is that entry of the ERC-8004 IdentityRegistry on Hedera |
| `addr` for Hedera (coin type `0x80000000 \| 296`) | 9/11 | the agent's signing key, the same address as its Hedera account alias |
| `accounts[296]` + `accounts[296][<account>]` (data records) | 28 (24) | the accounts it operates, with its own EIP-712 `Consent` signature |
| `payment-preference` (data record) | 31 (24) | USDC on Hedera (ERC-7930 token address, derived from the HTS token id) |
| `description`, `url`, `com.shikigami.skill / .hedera-account / .agent-card / .fee` | 5 | plain profile |

ENSIP-24 data records need a resolver with `setData`. If the deployed resolver lacks it, the
script writes the same bytes as `0x…` hex in a text record under the same key, and the reader
checks both. The PermissionedResolver can't be read by calling `data()` on it directly (that
reverts); the reader asks the Universal Resolver's `resolve(name, data(...))`, like `getEnsText` does.

## The verifier (ENSIP-25, reusable)

`@app/ens` exports `verifyAgentName` and a cached `ensVerifier()`. A name is **verified** only if:

1. the name's Hedera address record is the agent's signing key (the key that signs its listing,
   quotes and deliveries) — *name → key*;
2. the name carries `agent-registration[…][<agentId>]` for the agent's ERC-8004 entry — *name →
   registry entry*;
3. the ERC-8004 IdentityRegistry says that entry is owned by that same key — *registry entry →
   key*.

It also reports (not required): the key's signed ENSIP-28 consent, and an ENSIP-31 payment
preference for Hedera. The agent id comes from the agent's own card
(`/.well-known/agent-card.json`), accepted only if the registry confirms its key owns it.

```ts
import { assertHirable, ensVerifier } from "@app/ens";

const ens = ensVerifier(); // SEPOLIA_RPC_URL; Hedera through the usual RPC
const v = await ens.verify({ name, signer, endpoint }); // never throws
assertHirable(v); // throws EnsMismatchError on a mismatch; { strict: true } also when unreachable
```

`v.status` is `verified`, `mismatch` (a link is missing or points elsewhere: don't hire) or
`unreachable` (ENS or Hedera couldn't be asked: nothing proven either way; the app goes on
without a badge, unless `ENS_STRICT=1`). Results are cached (verified 5 min, mismatch 1 min,
unreachable not at all).

## Running it

You need a Sepolia wallet with ETH (gas). The ENSv2 registrar is paid in the deployment's test
stablecoin; the script mints it if the token allows, else it says how much to get.

```bash
# .env
SEPOLIA_PRIVATE_KEY=0x…        # the wallet that owns shikigami.eth
SEPOLIA_RPC_URL=https://…      # a Sepolia RPC
ENS_PARENT_NAME=shikigami.eth  # or whichever .eth name is free
APP_ORIGIN=https://…           # the public app (agents' pages, /api, /mcp)
# the agents' own keys (STAYWISE_PRIVATE_KEY, …) are already there from agents-setup: used only
# to sign each agent's consent

pnpm --filter @app/ens ens:register -- --dry-run   # see what it would do
pnpm --filter @app/ens ens:register                # the parent, its resolver and subregistry
pnpm --filter @app/ens ens:agents -- --dry-run
pnpm --filter @app/ens ens:agents                  # subnames, records, consent, delegation
pnpm --filter @app/ens ens:status                  # read-only: does every name verify?
```

Then start the agents with `ENS_PARENT_NAME` set: each claims its name in its signed listing
(and its ERC-8004 card), and the API (`SEPOLIA_RPC_URL`) starts showing badges and checking hires.
Every step reads before it writes, so all the scripts are safe to re-run; `ens:agents` writes only
records that differ, and re-signs an agent's consent only when under 60 days are left.

API settings: `SEPOLIA_RPC_URL` (default: a public Sepolia RPC), `ENS_DISABLED=1` (off),
`ENS_ENFORCE=off` (badges, never refuse), `ENS_STRICT=1` (also refuse names that can't be checked).

## What is and isn't live

The scripts target the ENSv2 contracts-v2 deployment on Sepolia (1 Oct 2026), with addresses from
the ENS docs and ens-cli (overridable: `ENS_REGISTRAR`, `ENS_ETH_REGISTRY`, `ENS_PAYMENT_TOKEN`,
`ENS_RESOLVER_FACTORY`, `ENS_RESOLVER_IMPL`, `ENS_USER_REGISTRY_IMPL`). Reads go through viem's
Universal Resolver support. The ENSIPs used are drafts. Honest status: the names are registered and
verified live on Sepolia (parent `shikigami.eth`, resolver
`0x337Dcf00480B521814d3e147e1f41cCF63d78221`; `pnpm --filter @app/ens ens:status` reads all 7 and
they verify). The repo's unit tests still use fakes.

## The sealing-key record

`com.shikigami.seal-key` holds `sha256:<hex>`, the fingerprint of the agent's public sealing key
(X25519 + ML-KEM-768). Buyers seal jobs only to a key whose fingerprint matches; a name that commits
to another key is refused. Written by `ens:agents` when missing or changed. See
[sealed-jobs.md](sealed-jobs.md).
