import { lookup as dnsLookup } from "node:dns";
import { isIP } from "node:net";
import { isBlockedAddress } from "../../net/ip-policy";

export type Lookup = (host: string) => Promise<string[]>;

const resolveAll: Lookup = (host) =>
  new Promise((ok, no) =>
    dnsLookup(host, { all: true }, (err, list) => (err ? no(err) : ok(list.map((a) => a.address)))),
  );

const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa)$/i;

/**
 * A connected server's address, checked before it's saved: https only, no credentials in it, a
 * public host (never a private, loopback, link-local or metadata address, by name or once
 * resolved). OpenAI's servers call it on the person's turns; the test connection calls it from
 * here, through agentFetch, which checks the address again at connect time. Returns the URL as
 * stored, or why it was refused (in words for the person).
 */
export async function checkMcpUrl(
  raw: string,
  lookup: Lookup = resolveAll,
): Promise<{ url: string } | { error: string }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "That isn't a web address." };
  }
  if (url.protocol !== "https:") return { error: "Use an https:// address." };
  if (url.username || url.password)
    return { error: "Put the token in the token field, not in the address." };
  if (url.href.length > 500) return { error: "That address is too long." };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const notPublic = { error: "Use a public address: local and private ones can't be reached." };
  if (isIP(host)) {
    if (isBlockedAddress(host)) return notPublic;
  } else {
    if (!host.includes(".") || LOCAL_NAME.test(host)) return notPublic;
    const addrs = await lookup(host).catch(() => [] as string[]);
    if (addrs.length === 0) return { error: "Couldn't find that server. Check the address." };
    if (addrs.some(isBlockedAddress)) return notPublic;
  }
  url.hash = "";
  return { url: url.href };
}
