import { fingerprint } from "@app/seal";
import { and, count, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import { isAddress, recoverMessageAddress } from "viem";
import { z } from "zod";
import { currentUser } from "../auth/current";
import type { Market, MarketAgent } from "../concierge/market";
import type { Db } from "../db/client";
import { type AgentReview, agentReviews, marketAgents } from "../db/schema";
import type { EnsBadge, EnsService } from "../ens/service";
import type { RecordPublisher } from "../records/publisher";
import type { MarketReads } from "../records/reads";
import type { Erc8004Market } from "./identity";
import type { AgentReviewService } from "./reviews";

/** Agents one person may list. */
export const MAX_LISTED = 3;
/** What an agent's key signs to show its owner runs it, for one account. */
export const listMessage = (agent: string, userId: string) =>
  `Shikigami: I run the agent ${agent.toLowerCase()} and list it on Shikigami from account ${userId}`;

const reviewView = (r: AgentReview | null, pub?: RecordPublisher) =>
  r && {
    status: r.status,
    operator: r.operator,
    checks: r.checks,
    note: r.note,
    checkedAt: r.checkedAt.toISOString(),
    record: pub?.link(r.hcsSeq, r.hcsTx)?.hashscan ?? null, // on the market's HCS topic
  };
const agentView = (
  a: MarketAgent,
  r: AgentReview | null,
  pub?: RecordPublisher,
  ens?: EnsBadge, // its ENS name, only if it could be checked
) => ({
  ens: ens ?? null,
  address: a.agent,
  name: a.name,
  skill: a.skill,
  title: a.title ?? null,
  description: a.description,
  feeUnits: a.feeUnits,
  service: a.service ?? null,
  delivered: a.delivered,
  disputes: a.disputes ?? 0,
  rating: a.rating ?? null,
  guestFields: a.guestFields ?? [], // what it gets of a traveller, besides name, email, phone
  kind: a.kind, // books a job, or answers per lookup
  review: reviewView(r, pub),
});

type Named = NonNullable<Awaited<ReturnType<EnsService["profile"]>>>;
/** What an agent page shows of its name: the checks behind the badge, and its records. */
const ensView = (n: Named) => ({
  name: n.agent.ens ?? null,
  status: n.verification?.status ?? null,
  reason: n.verification?.reason ?? null,
  agentId: n.verification?.agentId ?? null,
  checks: n.verification?.checks ?? [],
  records: n.records,
});

/**
 * The market's agents, public: each with its record and the marketplace's review (GET
 * /market/agents, /market/agents/:address), with links to its records on Hedera. Listing an
 * agent (a signed-in account, not a demo): its key signs that this account runs it, then the
 * review decides if it's shown.
 */
export function marketRoutes(
  db: Db,
  d: {
    market: Market;
    reviews: AgentReviewService;
    erc8004?: Erc8004Market;
    pub?: RecordPublisher; // links to records on the market's public topic
    reads?: MarketReads; // the agent's listing as it signed it
    ens?: EnsService; // ENS names: verified badges, records, lookups by name
  },
) {
  const app = new Hono();
  const find = async (address: string) =>
    (await d.market.all()).find((a) => a.agent.toLowerCase() === address.toLowerCase()) ?? null;

  app.get("/market/agents", async (c) => {
    const [agents, reviews] = await Promise.all([d.market.all(), d.reviews.all()]);
    const by = new Map(reviews.map((r) => [r.agent, r]));
    const names = (await d.ens?.badges(agents).catch(() => null)) ?? new Map<string, EnsBadge>();
    return c.json(
      agents.map((a) =>
        agentView(
          a,
          by.get(a.agent.toLowerCase()) ?? null,
          d.pub,
          names.get(a.agent.toLowerCase()),
        ),
      ),
    );
  });

  // An agent by its ENS name: the market's data plus what its name says, and whether the name
  // is proven to be it (name → ERC-8004 → key). 404 if no listed agent has the name.
  app.get("/market/ens/:name", async (c) => {
    const found = await d.ens?.profile(c.req.param("name")).catch(() => null);
    if (!found) return c.json({ error: "not_found" }, 404);
    return c.json({ address: found.agent.agent, ...ensView(found) });
  });

  app.get("/market/agents/:address", async (c) => {
    // By address, or by ENS name (/agents/staywise.shikigami.eth).
    const ref = c.req.param("address");
    const a = isAddress(ref)
      ? await find(ref)
      : await (d.ens?.find(ref) ?? Promise.resolve(null)).catch(() => null);
    if (!a) return c.json({ error: "not_found" }, 404);
    const address = a.agent;
    const r = await d.reviews.get(address);
    const erc8004 = (await d.erc8004?.view(a.agent, a.endpoint).catch(() => null)) ?? null;
    if (erc8004)
      // remembered with the agent, for anyone reading the market's tables
      void db
        .update(marketAgents)
        .set({ erc8004Id: erc8004.agentId })
        .where(eq(marketAgents.address, a.agent.toLowerCase()))
        .catch(() => {});
    const listed = a.listingOnTopic && d.pub?.link(a.listingOnTopic.seq, a.listingOnTopic.tx);
    const review = d.pub?.link(r?.hcsSeq, r?.hcsTx);
    const signed = await d.reads?.signedListing(a.agent).catch(() => null);
    const named = a.ens ? await d.ens?.profile(a.agent).catch(() => null) : null;
    // Its sealing key (docs/sealed-jobs.md): the fingerprint its ENS name commits to, and whether it does.
    const sealing = a.sealKey
      ? ((await d.ens?.sealing(a).catch(() => null)) ?? { status: "unverified" as const })
      : null;
    return c.json({
      ...agentView(a, r, d.pub, named?.badge ?? undefined),
      ensDetail: named ? ensView(named) : null,
      seal: a.sealKey ? { fingerprint: fingerprint(a.sealKey), status: sealing?.status } : null,
      form: a.form ?? null,
      endpointHost: new URL(a.endpoint).host,
      erc8004,
      hederaAccount: a.hederaAccount ?? null,
      // Exactly what the agent signed: its digest is in the listing's entry on the topic.
      signedListing: signed
        ? { record: signed.record, signature: signed.signature, digest: signed.digest }
        : null,
      links: [
        ...(a.hederaAccount
          ? [
              {
                label: "Its Hedera account",
                url: `https://hashscan.io/testnet/account/${a.hederaAccount}`,
              },
            ]
          : []),
        ...(listed ? [{ label: "Its signed listing (HCS)", url: listed.hashscan }] : []),
        ...(review ? [{ label: "Our review (HCS)", url: review.hashscan }] : []),
      ],
    });
  });

  app.get("/market/list/message", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const agent = c.req.query("agent") ?? "";
    if (!isAddress(agent))
      return c.json({ error: "bad_request", message: "That isn't an address." }, 400);
    return c.json({ message: listMessage(agent, user.id) });
  });

  app.post("/market/list", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const b = z
      .object({
        agent: z.string().refine(isAddress),
        signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!b.success)
      return c.json({ error: "bad_request", message: "An address and a signature." }, 400);
    const agent = b.data.agent.toLowerCase();
    if (user.isDemo)
      return c.json(
        {
          error: "demo_account",
          message:
            "Sign in with a passkey to list an agent: each agent has someone who answers for it.",
        },
        403,
      );
    const signer = await recoverMessageAddress({
      message: listMessage(agent, user.id),
      signature: b.data.signature as `0x${string}`,
    }).catch(() => null);
    if (signer?.toLowerCase() !== agent)
      return c.json(
        { error: "bad_signature", message: "That signature isn't from this agent's key." },
        403,
      );
    const a = await find(agent);
    if (!a)
      return c.json(
        {
          error: "not_listed",
          message:
            "Send its signed listing to the market first (the kit does it when the agent starts).",
        },
        404,
      );
    const prev = await d.reviews.get(agent);
    if (prev?.ownerUserId && prev.ownerUserId !== user.id)
      return c.json({ error: "taken", message: "Someone else lists this agent." }, 409);
    if (prev?.operator === "agentnet")
      return c.json({ error: "taken", message: "This is one of ours." }, 409);
    const [mine] = await db
      .select({ n: count() })
      .from(agentReviews)
      .where(and(eq(agentReviews.ownerUserId, user.id), ne(agentReviews.agent, agent)));
    if ((mine?.n ?? 0) >= MAX_LISTED)
      return c.json({ error: "too_many", message: `Up to ${MAX_LISTED} agents a person.` }, 409);
    const r = await d.reviews.review(a, { operator: "person", ownerUserId: user.id });
    return c.json(agentView(a, r, d.pub));
  });

  // The owner asks for a fresh review (after fixing what failed).
  app.post("/market/agents/:address/check", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const address = c.req.param("address");
    const r = isAddress(address) ? await d.reviews.get(address) : null;
    const a = r ? await find(address) : null;
    if (!r || !a || r.ownerUserId !== user.id) return c.json({ error: "not_found" }, 404);
    return c.json(
      agentView(
        a,
        await d.reviews.review(a, { operator: r.operator, ownerUserId: user.id }),
        d.pub,
      ),
    );
  });

  return app;
}
