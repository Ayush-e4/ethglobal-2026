import type { LiveEvent, LiveRecord } from "@app/shared";
import { formatUsdc } from "@app/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { BooksLine, BooksReader } from "../books/reader";
import type { Db } from "../db/client";
import { hires, marketAgents, marketReceipts, quotes } from "../db/schema";
import { agentActors, agentNamed } from "./actors";
import { booksProofs, type Net, txProofs } from "./links";
import { escrowStory } from "./scout-escrow";
import { SUBHIRE_PREFIX } from "./subhires";
import type { LiveSource } from "./types";

/**
 * Sub-hires from an agent's own signed books (Scout: `docs/scout.md`). The books are the record of
 * what Scout paid other agents for a job: a `cost` line of category `agent` (who was paid, how
 * much, the Hedera payment) under the escrow of the hire it was for, and a `decision` line when
 * it chose to skip an agent. They are read from the agent's HCS topic and checked against its own
 * signature (books/reader.ts), so nothing here is taken on the agent's word, and the people who
 * hired it see them nested under that hire without Scout posting a second receipt.
 * A sub-hire paid into escrow (a `cost` line that names its `escrow`) is one event whose state
 * follows the escrow: held, delivered, then released, or disputed and refunded (scout-escrow.ts).
 * (A `subhire-<escrow>` receipt, subhires.ts, still works for an agent that files those.)
 */

const SKIPPED = /^Skipped\b/;
const forJob = (lines: BooksLine[], job: string) =>
  lines.filter(
    (l) =>
      l.record.job?.toLowerCase() === job.toLowerCase() &&
      l.record.category === "agent" &&
      (l.record.kind === "cost" ||
        (l.record.kind === "decision" && SKIPPED.test(l.record.description))),
  );
/** Every line about the jobs' escrows: they tell where each held payment went. */
const aboutEscrows = (lines: BooksLine[]) => lines.filter((l) => l.record.escrow);

export const scoutSubHires =
  (reader: BooksReader): LiveSource =>
  async ({ db, chatId, net }) => {
    const mine = await db
      .select({
        id: hires.id,
        escrow: hires.escrowId,
        name: hires.agentName,
        address: quotes.agentAddress,
      })
      .from(hires)
      .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
      .where(eq(hires.chatId, chatId));
    const withEscrow = mine.filter((h): h is typeof h & { escrow: string } => !!h.escrow);
    if (!withEscrow.length) return [];
    const books = new Map<string, BooksLine[]>();
    for (const address of new Set(withEscrow.map((h) => h.address.toLowerCase())))
      books.set(address, (await reader.read(address).catch(() => null))?.lines ?? []);
    // A payment already filed as a `subhire-` receipt is shown by that, not twice.
    const filed = new Set(
      (
        await db
          .select({ tx: marketReceipts.hederaTx })
          .from(marketReceipts)
          .where(
            inArray(
              marketReceipts.task,
              withEscrow.map((h) => `${SUBHIRE_PREFIX}${h.escrow}`),
            ),
          )
      ).map((r) => r.tx),
    );
    const lines = withEscrow.map((h) => ({
      h,
      lines: forJob(books.get(h.address.toLowerCase()) ?? [], h.escrow).filter(
        (l) => !(l.record.tx && filed.has(l.record.tx)),
      ),
    }));
    const actors = await agentActors(db, [
      ...withEscrow.map((h) => h.address),
      ...lines.flatMap((x) => x.lines.map((l) => l.record.counterparty?.address ?? "")),
    ]);
    const out: LiveEvent[] = [];
    for (const { h, lines: ls } of lines)
      for (const l of ls) {
        const story = escrowStory(l, aboutEscrows(books.get(h.address.toLowerCase()) ?? []), net);
        const r = l.record;
        const boss = agentNamed(actors, h.name, h.address);
        const cp = r.counterparty;
        const other = agentNamed(actors, cp?.name ?? "another agent", cp?.address);
        const common = {
          id: `subhire:${h.id}:${r.id}`,
          at: new Date(r.at * 1000).toISOString(),
          kind: "subhire" as const,
          actor: boss,
          counterparty: other,
          parent: `delivered:${h.id}`, // it happens while the agent does the job
        };
        const proof = booksProofs(net, reader.topicId, l.seq, l.timestamp, `${boss.name}'s books`);
        const how = story
          ? `${story.steps.join(" → ")}. Held in escrow from ${boss.name}'s own mandate, so ${other.name} is paid only once the answer is accepted.`
          : `Paid from ${boss.name}'s own account, under its own spending limit.`;
        out.push(
          r.kind === "cost"
            ? {
                ...common,
                state: story?.state ?? "done",
                label: `${boss.name} hired ${other.name} for ${formatUsdc(BigInt(r.amountUnits))} USDC`,
                detail: `${r.description}. ${how}`,
                amountUnits: r.amountUnits,
                direction: "out",
                proofs: [
                  ...(story ? story.proofs : r.tx ? txProofs(net, r.tx, "Payment") : []),
                  ...proof,
                ],
              }
            : {
                ...common,
                state: "done",
                label: `${boss.name} chose not to hire ${other.name}`,
                detail: r.description,
                proofs: proof,
              },
        );
      }
    return out;
  };

/** The public ticker's version: every sub-hire any agent has filed in its books. */
export const booksSubHires =
  (reader: BooksReader) =>
  async (db: Db, net: Net): Promise<LiveRecord[]> => {
    const all = await reader.all().catch(() => new Map());
    const agents = [...all.keys()];
    if (!agents.length) return [];
    const rows = await db
      .select({ address: marketAgents.address, name: marketAgents.name })
      .from(marketAgents)
      .where(and(inArray(marketAgents.address, agents)));
    const out: LiveRecord[] = [];
    for (const [address, read] of all)
      for (const l of read.lines.slice(-40)) {
        const r = l.record;
        if (r.kind !== "cost" || r.category !== "agent") continue;
        const name = rows.find((x) => x.address === address)?.name ?? "An agent";
        out.push({
          id: `books:${address}:${r.id}`,
          at: new Date(r.at * 1000).toISOString(),
          kind: "subhire",
          label: `${name} hired ${r.counterparty?.name ?? "another agent"} for ${formatUsdc(BigInt(r.amountUnits))} USDC`,
          detail: r.escrow
            ? "Held in escrow from its own mandate, from its signed books on Hedera"
            : "From its own signed books on Hedera",
          amountUnits: r.amountUnits,
          agent: { name, address },
          proofs: [
            ...(r.tx ? txProofs(net, r.tx, "Payment") : []),
            ...booksProofs(net, reader.topicId, l.seq, l.timestamp, `${name}'s books`),
          ],
        });
      }
    return out;
  };
