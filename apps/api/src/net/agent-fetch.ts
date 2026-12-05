import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isBlockedAddress, isMetadataAddress } from "./ip-policy";

/** Why an agent's address was refused: callers treat it like any unreachable agent. */
export class AgentFetchError extends Error {}

export const MAX_BODY_BYTES = 1_000_000;
export const DEFAULT_TIMEOUT_MS = 10_000;

export interface AgentFetchOptions extends RequestInit {
  /** Largest body read, in bytes (default 1 MB); a bigger one is an error, never truncated. */
  maxBytes?: number;
  /** The listed endpoint (or a job link under it): the URL must share its origin. */
  sameOriginAs?: string;
}

interface Raw {
  status: number;
  headers: Headers;
  body: Uint8Array;
}
type Transport = (
  url: URL,
  init: RequestInit,
  maxBytes: number,
  signal: AbortSignal,
) => Promise<Raw>;

export interface AgentFetchDeps {
  /** Development and tests: http and local addresses allowed (never metadata). Default: NODE_ENV is not production, or AGENT_FETCH_ALLOW_LOCAL=1. */
  allowLocal?: boolean;
  /** Only to test the network path: the lookup, and what sends the request. */
  lookup?: (host: string) => Promise<string[]>;
  transport?: Transport;
}

const allowLocalByEnv = () =>
  process.env.NODE_ENV !== "production" || process.env.AGENT_FETCH_ALLOW_LOCAL === "1";

const resolveAll = (host: string) =>
  new Promise<string[]>((ok, no) =>
    dnsLookup(host, { all: true }, (err, list) => (err ? no(err) : ok(list.map((a) => a.address)))),
  );

async function readCapped(stream: ReadableStream<Uint8Array> | null, max: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = stream?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new AgentFetchError("the agent's reply is too big");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The platform's fetch, never following a redirect: for development, where agents are local. */
const globalTransport: Transport = async (url, init, max, signal) => {
  const res = await fetch(url.href, { ...init, redirect: "manual", signal });
  if (res.status >= 300 && res.status < 400)
    return { status: res.status, headers: res.headers, body: new Uint8Array() };
  return { status: res.status, headers: res.headers, body: await readCapped(res.body, max) };
};

/** https with the address checked at connect time, so a name can't answer differently after the check. */
function pinnedTransport(lookup: (host: string) => Promise<string[]>): Transport {
  return (url, init, max, signal) =>
    new Promise((ok, no) => {
      const req = httpsRequest(
        url,
        {
          method: init.method ?? "GET",
          headers: Object.fromEntries(new Headers(init.headers).entries()),
          signal,
          lookup: (host, opts, cb) => {
            lookup(host)
              .then((addrs) => {
                const bad = addrs.find(isBlockedAddress);
                if (bad || addrs.length === 0) throw new AgentFetchError("address not allowed");
                const all = (opts as { all?: boolean }).all;
                // biome-ignore lint/suspicious/noExplicitAny: node's lookup callback has two shapes
                const done = cb as any;
                if (all)
                  done(
                    null,
                    addrs.map((address) => ({ address, family: isIP(address) })),
                  );
                else done(null, addrs[0], isIP(addrs[0] ?? ""));
              })
              .catch((e) => cb(e, "", 0));
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers))
            if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
          if (status >= 300 && status < 400) {
            res.destroy();
            return ok({ status, headers, body: new Uint8Array() });
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > max) {
              res.destroy();
              no(new AgentFetchError("the agent's reply is too big"));
            } else chunks.push(c);
          });
          res.on("end", () => ok({ status, headers, body: Buffer.concat(chunks) }));
          res.on("error", no);
        },
      );
      req.on("error", no);
      req.end(typeof init.body === "string" ? init.body : undefined);
    });
}

/**
 * The one way the API calls an address an agent supplied (its endpoint, its job link). https only
 * and never a private, loopback, link-local or metadata address (the name is resolved and each
 * address checked, at connect time); a redirect is an error, not followed; the reply is size
 * capped; and the address must share the origin of `sameOriginAs`. Where development agents live
 * on localhost, `allowLocal` permits http and local addresses (never the metadata ones).
 * Returns a Response; throws AgentFetchError (or the network's error) when refused or failed.
 */
export async function agentFetch(
  input: string | URL,
  options: AgentFetchOptions = {},
  deps: AgentFetchDeps = {},
): Promise<Response> {
  const { maxBytes = MAX_BODY_BYTES, sameOriginAs, signal, ...init } = options;
  const allowLocal = deps.allowLocal ?? allowLocalByEnv();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new AgentFetchError("not a web address");
  }
  if (url.username || url.password) throw new AgentFetchError("no credentials in an address");
  if (url.protocol !== "https:" && !(allowLocal && url.protocol === "http:"))
    throw new AgentFetchError("agents are reached over https");
  if (sameOriginAs && new URL(sameOriginAs).origin !== url.origin)
    throw new AgentFetchError("not the agent's own address");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && (allowLocal ? isMetadataAddress(host) : isBlockedAddress(host)))
    throw new AgentFetchError("address not allowed");
  const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const lookup = deps.lookup ?? resolveAll;
  if (!allowLocal && !isIP(host)) {
    const addrs = await lookup(host).catch(() => []);
    if (addrs.length === 0 || addrs.some(isBlockedAddress))
      throw new AgentFetchError("address not allowed");
  }
  const send = deps.transport ?? (allowLocal ? globalTransport : pinnedTransport(lookup));
  const raw = await send(url, init, maxBytes, sig);
  if (raw.status >= 300 && raw.status < 400) throw new AgentFetchError("an agent's redirect");
  const empty = [101, 204, 205, 304].includes(raw.status);
  return new Response(empty ? null : Buffer.from(raw.body), {
    status: raw.status,
    headers: raw.headers,
  });
}

/**
 * A `fetch` for agent addresses (what `fetchImpl` defaults to where an agent's job is read, and
 * what the x402 payer sends through): accepts a Request too, as the payment wrapper passes one.
 */
const isRequestLike = (x: unknown): x is Request =>
  typeof x === "object" &&
  x !== null &&
  !(x instanceof URL) &&
  typeof (x as Request).url === "string" &&
  typeof (x as Request).method === "string" &&
  typeof (x as Request).clone === "function";

export const agentFetcher =
  (deps: AgentFetchDeps = {}, sameOriginAs?: string, maxBytes?: number): typeof fetch =>
  async (input, init) => {
    // Any Request-shaped object: under @hono/node-server (which swaps the global Request) a
    // `request.clone()` is not `instanceof Request`, and the x402 wrapper sends its paid retry as a
    // clone. Read as an address it failed every paid hire ("not a web address").
    if (isRequestLike(input)) {
      const body = input.body ? await input.clone().text() : undefined;
      return agentFetch(
        input.url,
        {
          method: input.method,
          headers: input.headers,
          body,
          signal: input.signal,
          ...init,
          sameOriginAs,
        } as AgentFetchOptions,
        deps,
      );
    }
    return agentFetch(
      input as string | URL,
      { ...init, sameOriginAs, maxBytes } as AgentFetchOptions,
      deps,
    );
  };
