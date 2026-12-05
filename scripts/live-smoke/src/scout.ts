import type { Session } from "./http";
import { getJson } from "./http";
import { hireAndDeliver } from "./paid";
import { type Result, timed } from "./report";

interface SubHire {
  escrow: string;
  steps: string[];
  tone: string;
  proofs?: { label: string; url: string }[];
}

/** Sub-hires that are new since `before` and went held, delivered, released. */
export function newReleased(before: Set<string>, now: SubHire[]): SubHire[] {
  return now.filter(
    (h) =>
      !before.has(h.escrow) &&
      h.tone === "done" &&
      ["held", "delivered", "released"].every((step, i) => h.steps[i] === step),
  );
}

/** Scout path: brief hired through the chat, delivered, and its sub-hires escrowed and released. */
export async function scoutPath(s: Session, base: string): Promise<Result> {
  return timed("scout: brief + escrowed sub-hire (0.02 USDC)", async () => {
    const agents = await getJson<{ name: string; address: string }[]>(`${base}/api/market/agents`);
    const scout = agents.find((a) => a.name === "Scout");
    if (!scout) throw new Error("Scout is not in the market list");
    const books = () =>
      getJson<{ subHires: SubHire[]; reconciliation?: { ok?: boolean } }>(
        `${base}/api/market/agents/${scout.address}/books`,
        45_000,
      );
    const before = new Set((await books()).subHires.map((h) => h.escrow));

    await s.demo();
    const r = await hireAndDeliver(s, {
      label: "Scout brief",
      agent: "Scout",
      ask:
        "Write me a short research brief on the Uniswap v3 protocol and the UNI token. " +
        "Use the Scout agent from the market.",
      deliverMs: 240_000,
      verify: (h, reply) => {
        if (reply.length < 80) throw new Error(`the brief is too short: ${reply}`);
        if (h.status !== "delivered" && h.status !== "released") throw new Error(h.status);
      },
    });

    // Scout writes its books to HCS and the mirror node lags: give the lines a minute to show.
    const deadline = Date.now() + 120_000;
    let released: SubHire[] = [];
    let last = await books();
    for (;;) {
      released = newReleased(before, last.subHires);
      if (released.length || Date.now() > deadline) break;
      await new Promise((res) => setTimeout(res, 6000));
      last = await books();
    }
    if (!released.length) {
      const seen = last.subHires
        .filter((h) => !before.has(h.escrow))
        .map((h) => `${h.escrow.slice(0, 10)}: ${h.steps.join(" > ")}`);
      throw new Error(
        `no new escrowed sub-hire went held > delivered > released (new: ${seen.join("; ") || "none"})`,
      );
    }
    if (last.reconciliation?.ok !== true) throw new Error("the books no longer reconcile");
    const proof = released[0]?.proofs?.at(-1)?.url;
    return {
      link: proof,
      note: `${released.length} sub-hire(s) held > delivered > released; brief ${r.reply.length} chars`,
    };
  });
}
