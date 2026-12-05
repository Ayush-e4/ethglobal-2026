import { firstOption, hireOutcome, needsPerson, pickQuote, usdc } from "./cards";
import { type HireView, type Session, until } from "./http";
import type { Result } from "./report";
import { timed } from "./report";
import type { Card, Turn } from "./sse";

const hashscan = (tx: string) =>
  `https://hashscan.io/testnet/transaction/${tx.replace(/@/, "-").replace(/\.(\d+)$/, "-$1")}`;
const stop = (t: Turn) => {
  if (t.error) throw new Error(`the reply failed: ${t.error}`);
  if (!t.done) throw new Error("the stream ended without `done`");
  const p = needsPerson(t.cards);
  if (p) throw new Error(`the assistant asked for a person (${p} card): a demo account should not`);
};

/** Cheap path: a paid lookup answered in one turn. Costs one lookup fee (0.002 USDC). */
export async function lookupPath(s: Session): Promise<Result> {
  return timed("paid lookup: Uniswap Price", async () => {
    await s.demo();
    const chat = await s.newChat("Smoke: price lookup");
    const t = await s.say(
      chat,
      "What is LINK worth in USDC on Uniswap right now? Use an agent from the market.",
    );
    stop(t);
    const answer = t.cards.find((c) => c.type === "answer" && c.payTx);
    if (!answer) {
      const kinds = t.cards.map((c) => c.type).join(", ") || "none";
      throw new Error(`no paid answer card (cards: ${kinds}); said: ${t.text.slice(0, 160)}`);
    }
    const tx = String(answer.payTx);
    return {
      link: hashscan(tx),
      note: `${String(answer.agentName)} for ${usdc(String(answer.feeUnits))} USDC: ${String(answer.title)}`,
    };
  });
}

export interface HireSpec {
  label: string;
  agent: string;
  ask: string;
  deliverMs: number;
  /** Looks at the delivered hire and the chat's last reply; throws if it is not good. */
  verify: (hire: HireView, lastReply: string) => void | Promise<void>;
}

/** Asks for the agent, chooses its offer the way the app does, and waits for delivery. */
export async function hireAndDeliver(s: Session, spec: HireSpec) {
  const chat = await s.newChat(`Smoke: ${spec.label}`);
  let turn = await s.say(chat, spec.ask);
  stop(turn);
  const cards: Card[] = [...turn.cards];
  // The assistant may ask which way first (an options card); tap the first, as a person would.
  for (let i = 0; i < 2 && !pickQuote(cards, spec.agent); i++) {
    const tap = firstOption(turn.cards);
    if (!tap) break;
    turn = await s.say(chat, tap);
    stop(turn);
    cards.push(...turn.cards);
  }
  const offer = pickQuote(cards, spec.agent);
  if (!offer) {
    const kinds = cards.map((c) => c.type).join(", ") || "none";
    throw new Error(
      `no offer from ${spec.agent} (cards: ${kinds}); said: ${turn.text.slice(0, 160)}`,
    );
  }
  const hired = await s.say(chat, offer.reply);
  stop(hired);
  if (!hired.cards.some((c) => c.type === "hire"))
    throw new Error(`choosing the offer made no hire card; said: ${hired.text.slice(0, 160)}`);
  const feeUnits = offer.feeUnits;

  const find = async () => (await s.hires(chat)).find((h) => h.agentName === spec.agent);
  const hire = await until(
    async () => (await find()) ?? null,
    (h) => !h || hireOutcome(h.status) !== "open",
    spec.deliverMs,
  );
  if (!hire) throw new Error("the hire is not listed on the chat");
  const outcome = hireOutcome(hire.status);
  if (outcome !== "done")
    throw new Error(
      `the hire is "${hire.status}" after ${spec.deliverMs / 1000}s: ${hire.note ?? ""}`,
    );
  // The follower posts a text deliverable into the chat a moment after marking it delivered.
  const reply = await until(
    async () => {
      const m = (await s.messages(chat)).filter((x) => x.role === "assistant");
      return m.at(-1)?.text ?? "";
    },
    (t) => t.length > 30,
    30_000,
    3000,
  );
  await spec.verify(hire, reply);
  return { hire, reply, feeUnits, payTx: hire.payTx };
}

export async function browsePath(s: Session): Promise<Result> {
  return timed("browse: read example.com (0.10 USDC)", async () => {
    await s.demo();
    const r = await hireAndDeliver(s, {
      label: "browse example.com",
      agent: "Browse",
      ask:
        "Use the Browse agent from the market to open https://example.com and tell me the " +
        "page's heading. Read only: do not submit anything.",
      deliverMs: 300_000,
      verify: (h, reply) => {
        if (!h.bookingRef) throw new Error("the delivery has no reference");
        if (!/example/i.test(reply))
          throw new Error(`the result does not mention the page: ${reply.slice(0, 160)}`);
      },
    });
    return {
      link: r.payTx ? hashscan(r.payTx) : undefined,
      note: `delivered; ${r.reply.slice(0, 80).replace(/\s+/g, " ")}`,
    };
  });
}
