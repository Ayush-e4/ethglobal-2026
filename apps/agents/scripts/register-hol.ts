// Registers an agent with the HOL Registry Broker (hol.org), the Hashgraph Online index of
// agents, so it is found by its A2A card. Reads only the agent's PUBLIC card; needs no key of ours.
//
//   pnpm --filter @app/agents register-hol -- --dry-run          # print what would be sent
//   REGISTRY_BROKER_API_KEY=… pnpm --filter @app/agents register-hol -- --quote
//   REGISTRY_BROKER_API_KEY=… pnpm --filter @app/agents register-hol -- --yes   # register
//
// Options: --agent <name> (default scout), --origin <https://…> (default the live site).
// Docs: https://hol.org/docs/registry-broker/getting-started/first-registration/
import { registrationPayload } from "./hol-payload";

const args = process.argv.slice(2).filter((a) => a !== "--");
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i < 0 ? undefined : args[i + 1];
};
const origin = opt("origin") ?? process.env.APP_ORIGIN ?? "https://heyshikigami.duckdns.org";
const agent = opt("agent") ?? "scout";
const cardUrl = `${origin}/a/${agent}/.well-known/agent-card.json`;

console.log(`agent card: ${cardUrl}`);
const res = await fetch(cardUrl, { signal: AbortSignal.timeout(15_000) });
if (!res.ok) throw new Error(`no agent card at ${cardUrl}: HTTP ${res.status}`);
const card = (await res.json()) as Parameters<typeof registrationPayload>[0] & { url?: string };
// The A2A JSON-RPC endpoint (POST /a2a), as the card's `url` says; communicationProtocol is a2a.
const endpoint = process.env.AGENT_ENDPOINT ?? card.url ?? `${origin}/a/${agent}/a2a`;

if (flag("dry-run") || !(flag("quote") || flag("yes"))) {
  const names = (n: string) => `<${n}>`;
  const payload = registrationPayload(card, endpoint, {
    ProfileType: { AI_AGENT: names("ProfileType.AI_AGENT") },
    AIAgentType: { MANUAL: names("AIAgentType.MANUAL") },
    AIAgentCapability: { DATA_ANALYSIS: names("AIAgentCapability.DATA_ANALYSIS") },
  });
  console.log("DRY RUN: nothing was sent. The payload for client.registerAgent():\n");
  console.log(JSON.stringify(payload, null, 2));
  console.log(`
To go live you need:
  1. REGISTRY_BROKER_API_KEY: an API key from https://hol.org/registry (or ledger auth with a
     Hedera account: client.authenticateWithLedgerCredentials).
  2. Credits: registration is free only inside HOL's complimentary evaluation allowance; check
     with --quote (it prints requiredCredits / shortfallCredits). 402 = buy credits.
  3. pnpm --filter @app/agents add @hashgraphonline/standards-sdk   (not a dependency yet)
  4. Re-run with --quote, then --yes. The UAID it returns goes into docs/hire-from-outside.md.`);
  process.exit(0);
}

// Either an API key, or (no sign-up) the agent's OWN Hedera account signs HOL's login challenge
// locally: SCOUT_ACCOUNT_ID + SCOUT_PRIVATE_KEY for --agent scout. The key never leaves this
// machine; only the signature does.
const key = process.env.REGISTRY_BROKER_API_KEY;
const envName = agent.toUpperCase().replace(/[^A-Z0-9]/g, "_");
const ledger = {
  accountId: process.env[`${envName}_ACCOUNT_ID`],
  privateKey: process.env[`${envName}_PRIVATE_KEY`],
};
if (!key && !(ledger.accountId && ledger.privateKey))
  throw new Error(
    `set REGISTRY_BROKER_API_KEY, or ${envName}_ACCOUNT_ID + ${envName}_PRIVATE_KEY (ledger login)`,
  );
// Loaded only now, and by name, so the package isn't needed to dry-run or typecheck.
const sdkName = "@hashgraphonline/standards-sdk";
const sdk = (await import(sdkName).catch(() => {
  throw new Error(`install it first: pnpm --filter @app/agents add ${sdkName}`);
})) as {
  RegistryBrokerClient: new (o: {
    apiKey?: string;
    baseUrl?: string;
  }) => {
    authenticateWithLedgerCredentials(o: {
      accountId: string;
      network: string;
      hederaPrivateKey: string;
      expiresInMinutes?: number;
      label?: string;
    }): Promise<unknown>;
    getRegistrationQuote(
      p: unknown,
    ): Promise<{ requiredCredits?: number; shortfallCredits?: number }>;
    registerAgent(p: unknown): Promise<{ uaid?: string; attemptId?: string }>;
    waitForRegistrationCompletion(
      id: string,
      o: { intervalMs: number; timeoutMs: number },
    ): Promise<{ status: string; uaid?: string }>;
  };
} & Parameters<typeof registrationPayload>[2];
const hashgraphSdk = "@hashgraph/sdk"; // installed with the HOL SDK, by name like it
const client = new sdk.RegistryBrokerClient(key ? { apiKey: key } : {});
if (!key) {
  await client.authenticateWithLedgerCredentials({
    accountId: ledger.accountId as string,
    network: `hedera:${process.env.HEDERA_NETWORK || "testnet"}`,
    // Our agents' keys are ECDSA, as raw hex; the SDK's PrivateKey.fromString would read raw hex
    // as ED25519 ("public key does not match"), so hand it over DER-encoded, which names the type.
    hederaPrivateKey: (
      (await import(hashgraphSdk)) as {
        PrivateKey: { fromStringECDSA(k: string): { toStringDer(): string } };
      }
    ).PrivateKey.fromStringECDSA((ledger.privateKey as string).replace(/^0x/, "")).toStringDer(),
    expiresInMinutes: 30,
    label: `shikigami ${agent}`,
  });
  console.log(`logged in to HOL as ${ledger.accountId} (the agent's own Hedera account)`);
}
const payload = registrationPayload(card, endpoint, sdk);
const quote = await client.getRegistrationQuote(payload);
console.log("quote:", quote);
if (flag("quote")) process.exit(0);
if ((quote.shortfallCredits ?? 0) > 0) throw new Error("not enough credits for this registration");

const reg = await client.registerAgent(payload);
let uaid = reg.uaid;
if (!uaid && reg.attemptId) {
  const done = await client.waitForRegistrationCompletion(reg.attemptId, {
    intervalMs: 2000,
    timeoutMs: 300_000,
  });
  if (done.status !== "completed") throw new Error(`registration ended: ${done.status}`);
  uaid = done.uaid;
}
console.log(`registered. HOL UAID: ${uaid}`);
