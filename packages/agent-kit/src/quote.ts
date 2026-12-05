import { randomBytes } from "node:crypto";
import type { JsonStore, PaidJob } from "@app/agents/kit";
import { inputOf } from "@app/agents/kit";
import { signOffer } from "@app/records";
import { checkForm, type Form, type FormValue, type Offer, parseUsdc } from "@app/shared";
import type { Hono } from "hono";
import type { Hex, LocalAccount } from "viem";
import { priceOf } from "./pricing";
import type { AgentDef, KitQuote } from "./types";

const TASK = /^[a-z0-9_.-]{1,64}$/;
const QUOTE_SECONDS = 600;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** "text: A short note, bullets: 3": what a buyer sees of the input when the agent says nothing. */
function describe(form: Form, input: Record<string, FormValue>): string {
  return Object.keys(form.properties)
    .filter((k) => input[k] !== undefined)
    .map((k) => `${k}: ${clip(String(input[k]), 60)}`)
    .join(", ");
}

/** The quote as the market sees it. */
export function toOffer(q: KitQuote): Offer {
  return {
    key: q.key,
    sig: q.sig,
    expiresAt: Math.floor(q.expiresAtMs / 1000),
    title: q.title,
    summary: q.summary,
    feeUnits: q.feeUnits,
    ...(q.details?.length ? { details: q.details } : {}),
  };
}

/**
 * GET /quote?task&…the form's fields: free. A bad form is a 400 with what's wrong; a good one
 * is an offer signed with the agent's key (the market drops any offer its key didn't sign), kept
 * until it expires so POST /book can find it.
 */
export function quoteRoute(
  app: Hono,
  d: {
    def: AgentDef;
    agent: LocalAccount;
    quotes: JsonStore<KitQuote>;
    jobs?: JsonStore<PaidJob>; // what its price strategy reads: the queue and the last hour
    undoSeconds?: number;
  },
) {
  const fixed = parseUsdc(d.def.feeUsd.replace("$", "")).toString();
  /** The fee for this quote: fixed, or the agent's strategy inside its range. */
  const feeFor = (input: Record<string, FormValue>) => {
    if (!d.def.pricing) return fixed;
    const now = Date.now() / 1000;
    const all = d.jobs?.all().map(([, j]) => j) ?? [];
    return priceOf(d.def.pricing, {
      queue: all.filter((j) => j.status === "held" || j.status === "booking").length,
      // `startsAt` is when the undo window ended: paid for that long before.
      jobsLastHour: all.filter((j) => j.startsAt - (d.undoSeconds ?? 60) >= now - 3600).length,
      input,
    }).toString();
  };
  app.get("/quote", async (c) => {
    const task = c.req.query("task") ?? "";
    if (!TASK.test(task)) return c.json({ error: "bad_request", issues: ["task"] }, 400);
    const filled = checkForm(d.def.form, inputOf(c), { coerce: true });
    if (!filled.ok) return c.json({ error: "bad_request", issues: filled.problems }, 400);
    const view = d.def.quoteView?.(filled.values) ?? {};
    const feeUnits = feeFor(filled.values);
    const stored: KitQuote = {
      key: `0x${randomBytes(32).toString("hex")}` as Hex,
      task,
      feeUnits,
      // A priced agent's escrow is exactly this quote's fee: /book adds it to a base of $0.
      ...(d.def.pricing ? { priceUnits: feeUnits } : {}),
      expiresAtMs: Date.now() + QUOTE_SECONDS * 1000,
      title: clip(view.title ?? d.def.title, 120),
      summary: clip(view.summary ?? `${d.def.title}: ${describe(d.def.form, filled.values)}`, 300),
      ...(view.details ? { details: view.details.slice(0, 6).map((l) => clip(l, 120)) } : {}),
      input: filled.values,
    };
    const sig = await signOffer(d.agent, toOffer(stored), task);
    d.quotes.set(stored.key, { ...stored, sig });
    return c.json({ offers: [toOffer({ ...stored, sig })] });
  });
}
