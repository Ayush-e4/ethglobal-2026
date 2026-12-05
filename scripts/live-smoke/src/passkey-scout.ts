// A pre-flight for a real person's first hire: what a new passkey account does, on the live app.
// Signs up with a software passkey (a Face ID wallet is made), asks for Scout, approves the
// spending limit with "Face ID", and checks Scout is hired from the wallet's own limit.
// Run: pnpm --filter @app/live-smoke exec tsx src/passkey-scout.ts
import { softPasskey } from "../../../apps/api/src/test/passkey";
import { firstOption, pickQuote } from "./cards";
import { Session, until } from "./http";
import type { Card } from "./sse";

const base = (process.env.BASE_URL || "https://heyshikigami.duckdns.org").replace(/\/+$/, "");
const s = new Session(base);
const device = softPasskey(base);
const ok = (m: string) => console.log(`✓ ${m}`);
const json = async <T>(r: Response, what: string): Promise<T> => {
  if (!r.ok) throw new Error(`${what}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return (await r.json()) as T;
};

const opts = await json<{ challenge: string }>(
  await s.post("/auth/passkey/register-options", {}),
  "register-options",
);
await json(
  await s.post("/auth/passkey/register", { response: device.register(opts.challenge) }),
  "register",
);
type Wallet = { status: string; hederaId: string | null; usdcUnits: string | null };
const w = await until(
  async () => (await s.get<{ wallet: Wallet | null }>("/wallet")).wallet,
  (x) => x?.status === "ready",
  120_000,
  3000,
);
if (w?.status !== "ready") throw new Error(`wallet not ready: ${JSON.stringify(w)}`);
ok(`signed up; wallet ${w.hederaId} holds ${Number(w.usdcUnits ?? 0) / 1e6} USDC`);

const chat = await s.newChat("Pre-flight: Scout from a passkey wallet");
const cards: Card[] = [];
let t = await s.say(
  chat,
  "Write me a short research brief on the Uniswap v3 protocol and the UNI token. Use the Scout agent from the market.",
);
cards.push(...t.cards);
for (let i = 0; i < 2 && !pickQuote(cards, "Scout"); i++) {
  const tap = firstOption(t.cards);
  if (!tap) break;
  t = await s.say(chat, tap);
  cards.push(...t.cards);
}
const offer = pickQuote(cards, "Scout");
if (!offer)
  throw new Error(
    `no Scout offer; cards ${cards.map((c) => c.type)}; said ${t.text.slice(0, 200)}`,
  );
ok(`Scout offered: ${offer.title} for ${Number(offer.feeUnits) / 1e6} USDC`);

t = await s.say(chat, offer.reply);
const limit = t.cards.find((c) => c.type === "limit");
if (!limit)
  throw new Error(
    `expected the limit card; cards ${t.cards.map((c) => c.type)}; said ${t.text.slice(0, 200)}`,
  );
ok(`limit card: up to ${Number(limit.budgetUnits) / 1e6} USDC for ${String(limit.agentName)}`);

const prep = await json<{ opId: string; options: { challenge: string } }>(
  await s.post(`/chats/${chat}/limits/face-id`, { payee: limit.payee }),
  "limits/face-id",
);
const set = await json<{ mandateId: string; tx: string }>(
  await s.post(
    `/chats/${chat}/limits`,
    { opId: prep.opId, response: device.signIn(prep.options.challenge) },
    90_000,
  ),
  "limits",
);
ok(`Face ID limit #${set.mandateId}: https://hashscan.io/testnet/transaction/${set.tx}`);

t = await s.say(chat, String(limit.reply));
const hire = t.cards.find((c) => c.type === "hire");
if (!hire)
  throw new Error(
    `no hire card; cards ${t.cards.map((c) => c.type)}; said ${t.text.slice(0, 200)}`,
  );
ok(`hired Scout from the wallet's limit; pay tx ${String(hire.payTx)}`);

const done = await until(
  async () => (await s.hires(chat)).find((h) => h.agentName === "Scout") ?? null,
  (h) => !!h && ["delivered", "released", "refunded", "failed", "cancelled"].includes(h.status),
  300_000,
  5000,
);
ok(`Scout: ${done?.status}${done?.bookingRef ? ` (${done.bookingRef})` : ""}`);
process.exit(done && ["delivered", "released"].includes(done.status) ? 0 : 1);
