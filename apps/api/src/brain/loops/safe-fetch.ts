import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** True for addresses that must never be fetched on a person's say-so (our own network). */
export function isPrivateAddress(ip: string): boolean {
  const v6 = ip.toLowerCase().replace(/^::ffff:/, "");
  if (isIP(v6) === 4) {
    const [a = 0, b = 0] = v6.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe8") ||
    v6.startsWith("fe9") ||
    v6.startsWith("fea") ||
    v6.startsWith("feb")
  );
}

export interface SafeFetchDeps {
  fetchImpl?: typeof fetch;
  resolve?: (host: string) => Promise<string[]>;
}

const MAX_BYTES = 500_000;
const defaultResolve = async (host: string) =>
  (await lookup(host, { all: true })).map((a) => a.address);

/**
 * A plain GET of a public web page for the watch checker: http(s) only, never a private
 * address (checked again at each redirect), 10 s, at most 500 KB. Returns the text, or an error.
 */
export async function safeGet(
  url: string,
  d: SafeFetchDeps = {},
): Promise<{ text: string } | { error: string }> {
  const doFetch = d.fetchImpl ?? fetch;
  const resolve = d.resolve ?? defaultResolve;
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    let u: URL;
    try {
      u = new URL(current);
    } catch {
      return { error: "bad url" };
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return { error: "not a web page" };
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const addrs = isIP(host) ? [host] : await resolve(host).catch(() => []);
    if (addrs.length === 0 || addrs.some(isPrivateAddress)) return { error: "address not allowed" };
    const res = await doFetch(u, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "user-agent": "ShikigamiWatch/1.0",
        accept: "text/html,text/plain,application/json",
      },
    }).catch(() => null);
    if (!res) return { error: "could not reach the page" };
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return { error: "bad redirect" };
      current = new URL(loc, u).toString();
      continue;
    }
    if (!res.ok) return { error: `the page answered ${res.status}` };
    const type = res.headers.get("content-type") ?? "";
    if (!/^(text\/|application\/(json|xhtml))/.test(type)) return { error: "not a text page" };
    const reader = res.body?.getReader();
    if (!reader) return { text: await res.text().then((t) => t.slice(0, MAX_BYTES)) };
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.length;
    }
    await reader.cancel().catch(() => {});
    return { text: new TextDecoder().decode(Buffer.concat(chunks)) };
  }
  return { error: "too many redirects" };
}

/** The readable words of a page: scripts, styles and tags gone, spaces squeezed. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
