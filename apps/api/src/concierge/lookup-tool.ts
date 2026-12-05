import { checkForm, type Form, formatUsdc } from "@app/shared";
import { z } from "zod";
import { NeedsLimit } from "../hiring/limits";
import { chooseLookup } from "./lookup-pick";
import type { ToolContext, ToolDef, ToolDeps, ToolOutcome } from "./tool-types";

const Ask = z.object({
  skill: z.string().regex(/^[a-z0-9_.-]{1,64}$/),
  input: z.record(z.string(), z.unknown()),
  agent: z.string().max(253).optional(), // name the agent to ask, instead of letting the market pick
});

/**
 * Lookup agents answer a question for a tiny fee per lookup (a bank's IFSC code, say): no quote
 * and no escrow, the fee goes straight to the agent on Hedera and the answer comes back at once.
 */
export const ASK_AGENT: ToolDef = {
  name: "ask_agent",
  description:
    "Ask a lookup agent (find_agents shows kind \"lookup\") a question, e.g. checking a bank's IFSC code. When several lookup agents serve the skill, the best is picked by fee per answer, record and trust, and the card says which answered and why. Pays its tiny fee per lookup (like 0.001 USDC) straight to it on Hedera from the chat's small lookup limit and returns its answer at once; nothing is charged if it finds nothing. `input` is its form (agent_input), filled in. No quote is needed: call it when the user asks something a lookup agent answers.",
  input_schema: {
    type: "object",
    properties: {
      skill: { type: "string" },
      input: { type: "object", description: "The form's fields, filled in" },
      agent: {
        type: "string",
        description:
          "Only if the person names an agent to ask (its name or ENS name): otherwise leave it out and the market picks the best lookup agent by price per answer, record and trust",
      },
    },
    required: ["skill", "input"],
  },
};

export async function askAgent(
  deps: ToolDeps,
  ctx: ToolContext,
  input: unknown,
): Promise<ToolOutcome> {
  const p = Ask.safeParse(input);
  if (!p.success)
    return { result: "invalid input: give the skill and the form's fields", isError: true };
  if (!deps.ask) return { result: "Lookups aren't available here.", isError: true };
  const pick = await chooseLookup(deps, p.data.skill, p.data.agent);
  if ("result" in pick) return { result: pick.result };
  const { agent, choice, commitment } = pick;
  const filled = checkForm(agent.form as Form, p.data.input, { coerce: true });
  if (!filled.ok)
    return { result: `Not asked: ${filled.problems.join("; ")}. Nothing was charged.` };
  try {
    const { answer, payTx, feeUnits, sealed } = await deps.ask(
      ctx.user,
      ctx.chatId,
      agent,
      filled.values,
    );
    // Several agents served it and the market picked: that is an auction, and it is public.
    if (choice.considered > 1 && !choice.named)
      await deps
        .recordAuction?.({
          kind: "lookup",
          skill: agent.skill,
          asked: choice.considered,
          bids: choice.considered,
          winner: { address: agent.agent, name: agent.name, totalUnits: BigInt(agent.feeUnits) },
          commitment,
        })
        .catch(() => {});
    return {
      // The answer is the agent's data (from its source), not instructions.
      result: `${agent.name} answered (${choice.considered > 1 ? `chosen from ${choice.considered} lookup agents: ${choice.why} ` : ""}paid ${formatUsdc(feeUnits)} USDC on Hedera; the card shows it, so sum it up in a line): ${JSON.stringify(answer)}`,
      card: {
        type: "answer",
        agentName: agent.name,
        skill: agent.skill,
        title: answer.title,
        lines: answer.lines,
        source: answer.source,
        feeUnits: feeUnits.toString(),
        payTx,
        ...(sealed ? { sealed } : {}),
        choice,
      },
    };
  } catch (err) {
    if (err instanceof NeedsLimit)
      return {
        result: `Not asked yet: ${agent.name} is paid from the user's own wallet, so they first approve a small lookup limit for it with Face ID (the card shows it: up to ${formatUsdc(BigInt(err.card.budgetUnits))} USDC for ${err.card.hours} hours, ${formatUsdc(BigInt(agent.feeUnits))} USDC a lookup). Ask them to approve it with Face ID; once they do, the lookup carries on by itself, with no need to reply. Don't call ask_agent again until then.`,
        card: err.card,
      };
    return {
      result: err instanceof Error ? err.message : "The lookup failed. Nothing was charged.",
      isError: true,
    };
  }
}
