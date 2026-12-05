import {
  aadFor,
  decodeEnvelope,
  digestOf,
  type Envelope,
  encodeEnvelope,
  openJson,
  type Purpose,
  sealJson,
} from "@app/seal";
import type { Context, Hono } from "hono";
import type { AgentSealing } from "./sealing";
import { REPLY_KEY } from "./sealing";

/** What a sealed request carried, once opened: the inputs, and where to seal the reply. */
export interface SealedRequest {
  input: Record<string, unknown>;
  replyTo?: string;
  digest: string; // names the request, so its reply can be bound to it
}

declare module "hono" {
  interface ContextVariableMap {
    sealed?: SealedRequest;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function parsePayload(v: unknown): { input: Record<string, unknown>; replyTo?: string } | null {
  if (!isObject(v) || !isObject(v.input)) return null;
  const replyTo = v.replyTo;
  if (replyTo !== undefined && (typeof replyTo !== "string" || !REPLY_KEY.test(replyTo)))
    return null;
  return { input: v.input, ...(replyTo ? { replyTo } : {}) };
}

/** Seals a JSON response to the buyer's key, keeping its status and headers (the x402 receipt). */
async function sealResponse(c: Context, aad: string, replyTo: string) {
  const res = c.res;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as unknown;
  if (body === null) return;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  c.res = new Response(JSON.stringify({ sealed: sealJson(replyTo, body, aad) }), {
    status: res.status,
    headers,
  });
}

/**
 * Sealed requests (docs/sealed-jobs.md). On GET /quote and GET /answer a `sealed` query
 * parameter carries one envelope, base64url, of `{input, replyTo}`: the form's fields and the
 * buyer's reply key. It is opened here and the route reads it with `inputOf(c)`; a 200 reply is
 * sealed to `replyTo`, bound to the request. On POST /book the body is `{quote, sealed}` with an
 * envelope (a JSON object) of `{input: {guest}, replyTo}`. Without `sealed`, nothing changes.
 * Register right after `guard(app)`, before the routes.
 */
export function sealedHttp(app: Hono, sealing?: AgentSealing): void {
  const open = (c: Context, purpose: Purpose, env: Envelope, ...ctx: string[]) => {
    if (!sealing)
      return c.json({ error: "not_sealed", message: "This agent takes no sealed input." }, 400);
    try {
      const p = parsePayload(
        openJson(sealing.secretKey, env, aadFor(purpose, sealing.address, ...ctx)),
      );
      if (p) return p;
    } catch {}
    return c.json(
      { error: "sealed_unreadable", message: "That sealed input could not be opened." },
      400,
    );
  };

  for (const route of ["quote", "answer"] as const) {
    app.use(`/${route}`, async (c, next) => {
      const raw = c.req.query("sealed");
      if (c.req.method !== "GET" || raw === undefined) return next();
      let env: Envelope;
      try {
        env = decodeEnvelope(raw);
      } catch {
        return c.json(
          { error: "sealed_unreadable", message: "That sealed input could not be read." },
          400,
        );
      }
      const task = c.req.query("task") ?? "";
      const opened = open(c, route, env, ...(route === "quote" ? [task] : []));
      if (!("input" in opened)) return opened;
      const digest = digestOf(raw);
      c.set("sealed", { ...opened, digest });
      await next();
      if (opened.replyTo && c.res.status === 200 && sealing)
        await sealResponse(
          c,
          aadFor(
            `${route}-reply` as Purpose,
            sealing.address,
            ...(route === "quote" ? [task] : []),
            digest,
          ),
          opened.replyTo,
        );
    });
  }

  app.use("/book", async (c, next) => {
    if (c.req.method !== "POST") return next();
    const body = (await c.req.json().catch(() => null)) as {
      quote?: unknown;
      sealed?: unknown;
    } | null;
    if (!isObject(body) || body.sealed === undefined) return next();
    if (typeof body.quote !== "string")
      return c.json({ error: "bad_request", issues: ["quote"] }, 400);
    const e = body.sealed as Envelope;
    const opened = open(c, "book", e, body.quote);
    if (!("input" in opened)) return opened;
    c.set("sealed", { ...opened, digest: digestOf(encodeEnvelope(e)) });
    return next();
  });
}

/**
 * The request's inputs: the opened envelope's when it was sealed (the query's own fields are then
 * ignored), else the plain query. A route calls this where it used to call `c.req.query()`.
 */
export const inputOf = (c: Context): Record<string, unknown> =>
  c.get("sealed")?.input ?? c.req.query();
