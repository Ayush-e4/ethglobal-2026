import { MandateClient, registryAddress } from "@app/mandates";
import { marketClient } from "@app/records";
import { type Answer, type Form, parseUsdc, type Service } from "@app/shared";
import { Hono } from "hono";
import { privateKeyToAccount } from "viem/accounts";
import { ensNameOf } from "../ens";
import { guard } from "../guard";
import { agentIdentity } from "../identity";
import { EscrowedLookups } from "../jobs/lookup-escrow";
import { lookupRoutes } from "../jobs/lookup-routes";
import { keepListed } from "../listing";
import { sealedHttp } from "../sealed-http";
import { agentSealing } from "../sealing";
import { JsonStore } from "../store";
import { BANKCHECK_FORM, ifscAnswer, type loadBankCheckConfig } from "./bankcheck";
import { type loadTwapConfig, twapAnswer, viemPools } from "./twap";
import { type loadUniswapPriceConfig, priceAnswer, UNISWAP_FORM, viemQuoter } from "./uniswap";

/** What every lookup agent is: who it is, and how it answers. */
interface LookupConfig {
  id: string;
  name: string;
  skill: string;
  title: string;
  description: string;
  service: Service;
  key: `0x${string}`;
  accountId: string;
  publicUrl: string;
  feeUsd: string;
  facilitatorUrl: string;
  marketUrl: string;
  dataDir: string;
  registryId?: string; // MandateRegistry's Hedera id: set, it accepts escrowed payments too
}

/**
 * Wires a lookup agent up: listed on the market as a lookup agent (signed, in the background),
 * its ERC-8004 identity, and GET /answer: found first, paid per lookup, never charged for nothing.
 */
async function startLookupAgent(
  config: LookupConfig,
  how: { form: Form; what: string; answer: (v: Record<string, unknown>) => Promise<Answer | null> },
) {
  const agent = privateKeyToAccount(config.key);
  const sealing = agentSealing(config.key, agent.address);
  const market = marketClient({ url: config.marketUrl, account: agent });
  void keepListed(market, {
    name: config.name,
    sealKey: sealing.publicKey,
    skill: config.skill,
    title: config.title,
    description: config.description,
    endpoint: config.publicUrl,
    hederaAccount: config.accountId,
    feeUnits: parseUsdc(config.feeUsd.replace("$", "")).toString(),
    form: how.form,
    service: config.service,
    kind: "lookup",
    ens: ensNameOf(config.name),
  });
  const app = new Hono();
  guard(app);
  sealedHttp(app, sealing);
  app.get("/health", (c) => c.json({ ok: true, agent: agent.address }));
  const escrow = config.registryId
    ? {
        registryId: config.registryId,
        payee: agent.address,
        lookups: new EscrowedLookups({
          registry: new MandateClient(registryAddress()),
          agent,
          jobs: new JsonStore(`${config.dataDir}/${config.id}-escrows.json`),
          feeUnits: parseUsdc(config.feeUsd.replace("$", "")),
          market,
          task: config.skill,
        }),
      }
    : undefined;
  escrow?.lookups.resume();
  lookupRoutes(app, {
    feeUsd: config.feeUsd,
    accountId: config.accountId,
    facilitatorUrl: config.facilitatorUrl,
    escrow,
    ...how,
  });
  const identity = agentIdentity({
    ...config,
    agent,
    sealing,
    ens: ensNameOf(config.name),
    form: how.form,
  });
  void identity.ensure(); // ERC-8004 on Hedera: once, in the background
  identity.routes(app);
  return { app, agent };
}

/** Bank Check: an IFSC code → the bank and branch. */
export const startBankCheck = (config: ReturnType<typeof loadBankCheckConfig>) =>
  startLookupAgent(config, {
    form: BANKCHECK_FORM,
    what: "Look up an IFSC code.",
    answer: (v) => ifscAnswer(String(v.ifsc)),
  });

/** Uniswap Price: a token's price in another, quoted onchain from Uniswap v3. */
export const startUniswapPrice = (config: ReturnType<typeof loadUniswapPriceConfig>) => {
  const reader = viemQuoter(config.rpcUrls);
  return startLookupAgent(config, {
    form: UNISWAP_FORM,
    what: "Price a token on Uniswap.",
    answer: (v) =>
      priceAnswer(
        {
          base: String(v.base),
          quote: v.quote as string | undefined,
          amount: v.amount as number | undefined,
        },
        reader,
      ),
  });
};

/** Uniswap TWAP: the same question as Uniswap Price, answered with the pool oracle's 30-minute average. */
export const startUniswapTwap = (config: ReturnType<typeof loadTwapConfig>) => {
  const reader = viemPools(config.rpcUrls);
  return startLookupAgent(config, {
    form: UNISWAP_FORM,
    what: "Price a token on Uniswap, averaged over 30 minutes.",
    answer: (v) =>
      twapAnswer(
        {
          base: String(v.base),
          quote: v.quote as string | undefined,
          amount: v.amount as number | undefined,
        },
        reader,
      ),
  });
};
