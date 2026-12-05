import { offerSigned } from "@app/records";
import { sealedGet } from "@app/seal";
import { checkForm, type Form, type Offer, QuoteReplySchema, type Service } from "@app/shared";
import { agentFetcher } from "../net/agent-fetch";
import type { MarketReads } from "../records/reads";
import { listingSealKey, type SealKey, type SealKeys, type SealStatus } from "../seal/keys";

export interface MarketAgent {
  name: string;
  skill: string;
  description: string;
  agent: `0x${string}`;
  endpoint: string;
  feeUnits: string; // its listed fee
  form?: Form; // what it needs filled to quote
  service?: Service; // how it does the job, in its own words
  title?: string; // its listing's title
  delivered: number; // paid jobs it delivered, by its own signed records
  rating?: { average: number; count: number }; // from the people who paid for its jobs
  disputes?: number; // its jobs a paying buyer reported a problem with
  hederaAccount?: string; // where it's paid
  guestFields?: ("bornOn" | "gender")[]; // the traveller's details it needs besides name, email, phone
  kind: "booking" | "lookup"; // a job with a quote and escrow, or an answer paid per lookup
  listingOnTopic?: { seq: number; tx: string }; // its signed listing on the market's HCS topic
  ens?: string; // the ENS name it claims in its signed listing (believed only once verified)
  sealKey?: string; // its public sealing key, from its signed listing (docs/sealed-jobs.md)
}

/** At most this many agents are asked for one job: the best rated and most reliable first. */
export const MAX_ASKED = 10;

/** A firm offer, with the agent that made it (and signed its terms). */
export type MarketOffer = Offer & {
  key: `0x${string}`;
  agent: MarketAgent;
  /** Asked sealed: the key it was sealed to is verified by ENS, or only the listing's. */
  sealed?: Exclude<SealStatus, "none" | "mismatch">;
};

/** Third-party endpoints: http(s) only, a time limit and a size cap. */
async function getJson(url: URL, fetchImpl: typeof fetch): Promise<unknown> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("bad endpoint");
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(45_000) });
  const text = await res.text();
  if (!res.ok || text.length > 128_000) throw new Error(`HTTP ${res.status}`);
  return JSON.parse(text);
}

/**
 * A rating's weight in ranking: the average, pulled towards neutral (3 stars) as if two more
 * people had given 3, so one 5-star rating can't top the market. Unrated agents count as 3.
 */
export const ratingScore = (r?: { average: number; count: number }) =>
  r ? (r.average * r.count + 3 * 2) / (r.count + 2) : 3;

/** Its record: jobs delivered, with each reported problem counting against it as three. */
export const track = (a: MarketAgent) => a.delivered - 3 * (a.disputes ?? 0);

/** Best rated by the people who paid for its jobs first, then the best record, then the lower fee. */
export const rankAgents = (agents: MarketAgent[]) =>
  [...agents].sort(
    (a, b) =>
      ratingScore(b.rating) - ratingScore(a.rating) ||
      track(b) - track(a) ||
      Number(BigInt(a.feeUnits) - BigInt(b.feeUnits)),
  );

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
/** Words that say nothing about the job: "a flight from Mumbai" mustn't match "choose from". */
const FILLER = new Set(
  "the and for from with that this into onto near about around via book booking booked find need want get please can could will would just some any one two also then your our my me agent agents job jobs".split(
    " ",
  ),
);
const WEB = ["website", "websites", "site", "sites", "page", "pages", "web", "browse", "browser"];
/**
 * How well an agent matches a need in plain words: its skill counts most, then its listing and
 * how it works, then its description. Plain word overlap: enough for a market of hundreds.
 */
export function matchScore(a: MarketAgent, need: string) {
  const want = new Set(words(need).filter((w) => w.length > 2 && !FILLER.has(w)));
  // A web address in the need is a job on a website, whatever else it says.
  if (/https?:\/\/|\bwww\./i.test(need)) for (const w of WEB) want.add(w);
  const hits = (text: string | undefined, weight: number) =>
    words(text ?? "").filter(
      (w) => want.has(w) || want.has(`${w}s`) || want.has(w.replace(/s$/, "")),
    ).length * weight;
  return (
    hits(a.skill, 5) +
    hits(a.title, 2) +
    hits(a.service?.model, 2) +
    hits(a.service?.promise, 1) +
    hits(a.description, 1) +
    hits(a.name, 1)
  );
}

/** Cheapest first, then the lower fee. */
export const rankOffers = (offers: MarketOffer[]) =>
  [...offers].sort(
    (a, b) =>
      (a.price?.amount ?? Number.POSITIVE_INFINITY) -
        (b.price?.amount ?? Number.POSITIVE_INFINITY) ||
      Number(BigInt(a.feeUnits) - BigInt(b.feeUnits)),
  );

/**
 * The market as the concierge sees it: agents listed with the form each needs (their signed
 * listings, kept in Postgres), and live offers from their own APIs. An offer only counts if the
 * agent's own key signed its terms for this task, so an agent's API can't claim a price its key
 * didn't commit to.
 */
export function marketOf(
  reads: MarketReads,
  fetchImpl: typeof fetch = agentFetcher(),
  shown?: () => Promise<Set<string>>, // the agents our review let in (lowercase addresses)
  sealKeys: SealKeys = listingSealKey, // the key to seal a quote request to, if the agent has one
) {
  /** The listed agents: only those our review let in, unless `all` (for the review itself). */
  async function agents(skill?: string, all = false): Promise<MarketAgent[]> {
    const hint = <T>(what: string, p: Promise<Map<string, T>>) =>
      // Reliability and ratings are ranking hints: without them, the market still works.
      p.catch((err) => {
        console.error(`market: ${what} unavailable: ${String(err).slice(0, 120)}`);
        return new Map<string, T>();
      });
    const [found, delivered, rated, disputed] = await Promise.all([
      reads.agents(skill),
      hint("deliveries", reads.delivered()),
      hint("ratings", reads.ratings()),
      hint("disputes", reads.disputes()),
    ]);
    const allowed = all || !shown ? null : await shown();
    return found
      .filter((r) => !allowed || allowed.has(r.agent.address))
      .map(({ agent: a, hcsSeq, hcsTx, payload }) => ({
        name: a.name,
        skill: a.skill,
        description: a.description,
        agent: a.address as `0x${string}`,
        endpoint: a.endpoint,
        feeUnits: a.feeUnits.toString(),
        form: a.form ?? undefined,
        service: a.service ?? undefined,
        title: a.title,
        delivered: delivered.get(a.address) ?? 0,
        rating: rated.get(a.address),
        disputes: disputed.get(a.address) ?? 0,
        hederaAccount: a.hederaAccount,
        guestFields: a.guest ?? undefined, // [] still means "books in someone's name"
        kind: a.kind,
        listingOnTopic: hcsSeq && hcsTx ? { seq: hcsSeq, tx: hcsTx } : undefined,
        ens: typeof payload?.ens === "string" ? payload.ens : undefined,
        sealKey: typeof payload?.sealKey === "string" ? payload.sealKey : undefined,
      }));
  }

  return {
    agents,
    /** Every listed agent, reviewed or not: for the review and the agent pages. */
    all: () => agents(undefined, true),

    /**
     * Agents that can quote, best match for a need in plain words first (all of them, most
     * reliable first, when there's no need or nothing matches).
     */
    async search(need?: string, limit = 8) {
      const quoting = (await agents()).filter((a) => a.form);
      const scored = need
        ? quoting.map((a) => ({ a, score: matchScore(a, need) })).filter((x) => x.score > 0)
        : [];
      // Only the agents that match about as well as the best one: no hotels for a flight.
      const top = Math.max(0, ...scored.map((x) => x.score));
      const close = scored.filter((x) => x.score * 2 >= top);
      const found = close.length
        ? close.sort((x, y) => y.score - x.score).map((x) => x.a)
        : rankAgents(quoting);
      return { agents: found.slice(0, limit), matched: scored.length > 0, total: quoting.length };
    },

    /** What the agents with this skill need filled to quote it. */
    async forms(skill: string) {
      return (await agents(skill)).flatMap((a) => (a.form ? [{ agent: a, form: a.form }] : []));
    },

    /**
     * Asks every agent with this skill for firm offers. The input is checked against each
     * agent's own form first; `problems` says what was wrong, per agent.
     */
    async quotes(skill: string, input: unknown) {
      const task = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const all = (await agents(skill)).filter((a) => a.form);
      const quoting = rankAgents(all.filter((a) => a.kind !== "lookup")).slice(0, MAX_ASKED);
      const problems: string[] = [];
      const declined: { agent: string; why: string }[] = []; // asked or skipped, and why
      let asked = 0; // agents the request was actually sent to
      const skip = (agent: string, why: string, line = `${agent}: ${why}`) => {
        problems.push(line);
        declined.push({ agent, why });
      };
      if (quoting.length === 0)
        problems.push(
          all.length > 0
            ? `"${skill}" agents answer per lookup, without quotes: use ask_agent.`
            : `No agent on the market quotes "${skill}" yet.`,
        );
      const replies = await Promise.all(
        quoting.map(async (agent) => {
          const filled = checkForm(agent.form as Form, input);
          if (!filled.ok) {
            skip(agent.name, filled.problems.join("; "));
            return [];
          }
          // An agent that publishes a sealing key gets the form sealed to it: the request, and so
          // the reply, are unreadable to anything between us (docs/sealed-jobs.md).
          const seal: SealKey = await sealKeys(agent).catch(() => ({ status: "none" }));
          if (seal.status === "mismatch") {
            skip(
              agent.name,
              "its sealing key is not the one its ENS name commits to, so it wasn't asked.",
            );
            return [];
          }
          const call = seal.key
            ? sealedGet({
                purpose: "quote",
                agent: agent.agent,
                agentKey: seal.key,
                task,
                input: filled.values,
              })
            : null;
          const base = agent.endpoint.endsWith("/") ? agent.endpoint : `${agent.endpoint}/`;
          const url = new URL("quote", base);
          url.searchParams.set("task", task);
          if (call) url.searchParams.set("sealed", call.param);
          else
            for (const [k, v] of Object.entries(filled.values)) url.searchParams.set(k, String(v));
          asked++;
          const got = await getJson(url, fetchImpl).catch(() => null);
          const body =
            call && got
              ? (() => {
                  try {
                    return call.open(got);
                  } catch {
                    return null;
                  }
                })()
              : got;
          const reply = QuoteReplySchema.safeParse(body);
          if (!reply.success)
            skip(agent.name, "had nothing for that.", `${agent.name} had nothing for that.`);
          const sealed: MarketOffer["sealed"] = call
            ? seal.status === "verified"
              ? "verified"
              : "unverified"
            : undefined;
          return reply.success
            ? reply.data.offers.map((o) => ({ ...o, agent, ...(sealed ? { sealed } : {}) }))
            : [];
        }),
      );
      const offered = replies.flat();
      // Only offers whose terms the agent's own key signed, for this task, still valid.
      const ok = await Promise.all(offered.map((o) => offerSigned(o, o.agent.agent, task)));
      const offers = offered
        .filter((_, i) => ok[i])
        .map((o) => ({ ...o, key: o.key as `0x${string}` }));
      for (const name of new Set(offered.filter((_, i) => !ok[i]).map((o) => o.agent.name)))
        skip(
          name,
          "its offers weren't signed by its key, so they're left out.",
          `${name}'s offers weren't signed by its key, so they're left out.`,
        );
      return { task, offers: rankOffers(offers), problems, asked, declined };
    },
  };
}

export type Market = ReturnType<typeof marketOf>;
