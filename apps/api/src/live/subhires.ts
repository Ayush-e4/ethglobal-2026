import type { LiveActor, LiveEvent } from "@app/shared";
import { formatUsdc } from "@app/shared";
import { eq, inArray } from "drizzle-orm";
import { hires, marketAgents, marketDeliveries, marketReceipts, quotes } from "../db/schema";
import { agentActors, agentNamed } from "./actors";
import { topicProofs, txProofs } from "./links";
import type { LiveSource } from "./types";

/**
 * The receipt task that marks an agent hiring another agent for a job it was hired for:
 * `subhire-<the escrow of the job the first agent was hired for>`. The receipt's `job` is the new
 * escrow, `payer` is the hiring agent's Hedera account, `hederaTx` the payment. This is the
 * contract Scout's sub-hires follow (docs/live.md); nothing here changes when they appear.
 */
export const SUBHIRE_PREFIX = "subhire-";

/** Who hired whom, for how much, under the hire that caused it: the chain. */
export const subHireEvents: LiveSource = async ({ db, chatId, net }) => {
  const parents = await db
    .select({
      id: hires.id,
      escrow: hires.escrowId,
      address: quotes.agentAddress,
      name: hires.agentName,
    })
    .from(hires)
    .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
    .where(eq(hires.chatId, chatId));
  const escrows = parents.map((p) => p.escrow).filter((e): e is string => !!e);
  if (!escrows.length) return [];
  const receipts = await db
    .select()
    .from(marketReceipts)
    .where(
      inArray(
        marketReceipts.task,
        escrows.map((e) => `${SUBHIRE_PREFIX}${e}`),
      ),
    );
  if (!receipts.length) return [];
  const children = await db
    .select({ job: marketDeliveries.escrowId, agent: marketDeliveries.agent })
    .from(marketDeliveries)
    .where(
      inArray(
        marketDeliveries.escrowId,
        receipts.map((r) => r.job),
      ),
    );
  const byAccount = await db
    .select({ address: marketAgents.address, account: marketAgents.hederaAccount })
    .from(marketAgents)
    .where(
      inArray(
        marketAgents.hederaAccount,
        receipts.map((r) => r.payTo),
      ),
    );
  const actors = await agentActors(db, [
    ...parents.map((p) => p.address),
    ...children.map((c) => c.agent),
    ...byAccount.map((a) => a.address),
  ]);
  const out: LiveEvent[] = [];
  for (const r of receipts) {
    const parent = parents.find((p) => `${SUBHIRE_PREFIX}${p.escrow}` === r.task);
    if (!parent) continue;
    const boss = agentNamed(actors, parent.name, parent.address);
    const childAddress =
      children.find((c) => c.job === r.job)?.agent ??
      byAccount.find((a) => a.account === r.payTo)?.address;
    const child: LiveActor = childAddress
      ? agentNamed(actors, "another agent", childAddress)
      : { kind: "agent", name: "another agent" };
    out.push({
      id: `subhire:${r.id}`,
      at: r.createdAt.toISOString(),
      kind: "subhire",
      state: "done",
      actor: boss,
      counterparty: child,
      label: `${boss.name} hired ${child.name} for ${formatUsdc(r.amountUnits)} USDC`,
      detail: "An agent paying an agent, through the same escrow.",
      amountUnits: r.amountUnits.toString(),
      direction: "out",
      parent: `delivered:${parent.id}`, // it happens while the agent does the job
      proofs: [
        ...txProofs(net, r.hederaTx, "Escrow payment"),
        ...topicProofs(net, r.hcsSeq, r.hcsTx),
      ],
    });
  }
  return out;
};
