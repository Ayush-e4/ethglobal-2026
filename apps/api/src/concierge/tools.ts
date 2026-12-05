import { z } from "zod";
import { NeedsLimit } from "../hiring/limits";
import { NeedsTraveller } from "../travellers/service";
import { AGENT_PROFILE, agentProfile, byName, ensFields, nameIn } from "./ens-tool";
import { ASK_AGENT, askAgent } from "./lookup-tool";
import { GET_QUOTES, getQuotes } from "./quotes-tool";
import type { ToolContext, ToolDef, ToolDeps, ToolOutcome } from "./tool-types";

export type { ToolContext, ToolDef, ToolDeps, ToolOutcome } from "./tool-types";

const Skill = z.string().regex(/^[a-z0-9_.-]{1,64}$/);
const FindAgents = z.object({
  need: z.string().max(300).optional(),
  skill: Skill.optional(),
  name: z.string().max(253).optional(), // an ENS name
});
const AgentInput = z.object({ skill: Skill });
const Hire = z.object({ quote: z.string().regex(/^0x[0-9a-fA-F]{64}$/) });

/**
 * The market, in five generic tools: who does a job, what they need to know, firm offers from
 * all of them, hiring one, and asking a lookup agent. A new agent needs no new tool: it
 * publishes its form.
 */
export const TOOLS: ToolDef[] = [
  {
    name: "find_agents",
    description:
      "Search the open market for agents that can do a job, by what the user needs in plain words, or list one skill's agents. Returns each agent's skill, fee, how it does the job (its service model and promise, in its own words) how many paid jobs it has delivered and how many of those a buyer reported a problem with, and its rating by the people who paid for its jobs (one per hire; all on its public record on Hedera). Use it to learn which skill to quote, and to explain the agents' different ways of working.",
    input_schema: {
      type: "object",
      properties: {
        need: { type: "string", description: "What the user wants done, in plain words" },
        skill: { type: "string", description: "A skill name, if you know it" },
        name: { type: "string", description: "An agent's ENS name, like staywise.shikigami.eth" },
      },
      required: [],
    },
  },
  {
    name: "agent_input",
    description:
      "The form agents with this skill need filled to quote a job: each field, its type and what it means. Read it before get_quotes, and ask the user for anything required that you don't know yet.",
    input_schema: {
      type: "object",
      properties: { skill: { type: "string" } },
      required: ["skill"],
    },
  },
  GET_QUOTES,
  {
    name: "hire",
    description:
      "Hire the agent for an offer shown in this chat, once the user has clearly chosen it. Pays the agent's fee from the user's spending limit into escrow; the user has a short window to undo, then the agent does the job. Never call it without the user choosing.",
    input_schema: {
      type: "object",
      properties: {
        quote: { type: "string", description: "The offer's key (0x…) from get_quotes" },
      },
      required: ["quote"],
    },
  },
  AGENT_PROFILE,
  ASK_AGENT,
];

const usdc = (units: string) => (Number(units) / 1e6).toFixed(2);

const invalid = (what: string): ToolOutcome => ({
  result: `invalid input: ${what}`,
  isError: true,
});

/** Runs one tool call after validating its input (inputs can arrive truncated when streamed). */
/** An agent's rating by the people who paid for its jobs (one per hire), for Claude to read. */
const rated = (r?: { average: number; count: number }) =>
  r
    ? `${r.average.toFixed(1)}/5 from ${r.count} paid ${r.count === 1 ? "hire" : "hires"}`
    : "no ratings yet";

export async function runTool(
  deps: ToolDeps,
  ctx: ToolContext,
  name: string,
  input: unknown,
): Promise<ToolOutcome> {
  const { market } = deps;
  if (name === "find_agents") {
    const p = FindAgents.safeParse(input);
    if (!p.success) return invalid("need is plain words; skill is a short name");
    const asked = nameIn(p.data.need, p.data.name);
    const found = asked
      ? { agents: await byName(deps, asked), matched: true, total: 0 }
      : p.data.skill
        ? {
            agents: (await market.agents(p.data.skill)).filter((a) => a.form),
            matched: true,
            total: 0,
          }
        : await market.search(p.data.need);
    const agents = found.agents;
    if (agents.length === 0)
      return {
        result: asked
          ? `No agent on the market has the ENS name ${asked}.`
          : "No agents on the market can do that yet.",
      };
    const names = (await deps.ens?.badges(agents)) ?? new Map();
    const lead = found.matched
      ? ""
      : "Nothing matched that need; here is the market, most reliable first. ";
    const out: ToolOutcome = {
      result:
        lead +
        JSON.stringify(
          agents.map((a) => ({
            name: a.name,
            skill: a.skill,
            kind: a.kind,
            fee:
              a.kind === "lookup"
                ? `${(Number(a.feeUnits) / 1e6).toFixed(3)} USDC per lookup`
                : `${usdc(a.feeUnits)} USDC`,
            model: a.service?.model,
            promise: a.service?.promise,
            afterwards: a.service?.afterwards,
            // jobs delivered; for a lookup agent, paid answers delivered
            delivered: a.delivered,
            reportedProblems: a.disputes ?? 0,
            rating: rated(a.rating),
            about: a.description,
            ...ensFields(names.get(a.agent.toLowerCase())),
          })),
        ),
      card: {
        type: "agents",
        skill:
          p.data.skill ??
          (new Set(agents.map((a) => a.skill)).size === 1 ? (agents[0]?.skill ?? "all") : "all"),
        agents: agents.map((a) => ({
          name: a.name,
          skill: a.skill,
          title: a.name,
          description: a.service?.promise ?? a.description,
          priceUnits: a.feeUnits,
          agent: a.agent,
          endpoint: a.endpoint,
          model: a.service?.model,
          delivered: a.delivered,
          disputes: a.disputes,
          rating: a.rating,
          kind: a.kind,
          ...ensFields(names.get(a.agent.toLowerCase())),
        })),
      },
    };
    // Nothing matched what they asked for: the market goes to the model, not on screen as a card.
    return found.matched || !p.data.need ? out : { result: out.result };
  }
  if (name === "agent_profile") return agentProfile(deps, input);
  if (name === "ask_agent") return askAgent(deps, ctx, input);
  if (name === "agent_input") {
    const p = AgentInput.safeParse(input);
    if (!p.success) return invalid("skill must be a short name (find_agents gives it)");
    const forms = await market.forms(p.data.skill);
    if (forms.length === 0)
      return { result: `No agent on the market quotes "${p.data.skill}" yet.` };
    // Agents with a skill usually share a form; show each distinct one once.
    const distinct = new Map<string, { agents: string[]; form: unknown }>();
    for (const { agent, form } of forms) {
      const id = JSON.stringify(form);
      const seen = distinct.get(id) ?? { agents: [], form };
      seen.agents.push(agent.name);
      distinct.set(id, seen);
    }
    return { result: JSON.stringify([...distinct.values()]) };
  }
  if (name === "get_quotes") return getQuotes(deps, ctx, input);
  if (name === "hire") {
    const p = Hire.safeParse(input);
    if (!p.success) return invalid("give the offer's 0x key");
    try {
      const h = await deps.hire(ctx.user, ctx.chatId, p.data.quote);
      const undo = h.undoUntil ?? new Date();
      const secs = Math.max(0, Math.round((undo.getTime() - Date.now()) / 1000));
      return {
        result: `The agent is hired, but the job is NOT done yet: ${h.priceUnits ? `the price of what it buys (₹${Number(h.priceUnits).toLocaleString("en-IN")}, at testnet scale) and ` : ""}its ${usdc(h.feeUnits.toString())} USDC fee are held in escrow; the agent pays any supplier (a hotel or airline, say) with a one-time card once it starts, and for about ${secs} more seconds the user can undo with the card's Undo button (the card counts down; don't give a clock time). After that the agent does the job and the chat gets the result (e.g. a brief, an answer or a reference). Say this plainly; don't call it done yet.`,
        card: {
          type: "hire",
          hireId: h.id,
          title: h.title,
          feeUnits: h.feeUnits.toString(),
          undoUntil: undo.toISOString(),
          payTx: h.payTx ?? "",
          ...(h.sealed ? { sealed: h.sealed } : {}),
        },
      };
    } catch (err) {
      if (err instanceof NeedsTraveller)
        return {
          result: `Not hired yet: first, who is it for? The card shows the user's saved people, or a form for someone new; the details stay private (they go only to ${err.card.agentName}, for this job), so don't ask for names, emails or phone numbers in chat. Ask them to choose on the card; once they do, the app sends the hire again. Don't call hire again until then.`,
          card: err.card,
        };
      if (err instanceof NeedsLimit)
        return {
          result: `Not hired yet: ${err.card.agentName} is paid from the user's own wallet, so they first approve a spending limit for it with Face ID (the card shows it: up to ${usdc(err.card.budgetUnits)} USDC in this chat for ${err.card.hours} hours). Ask them to approve it with Face ID; once they do, the job carries on by itself, with no need to reply. Don't call hire again until then.`,
          card: err.card,
        };
      return {
        result: err instanceof Error ? err.message : "The job failed. Nothing was charged.",
        isError: true,
      };
    }
  }
  return { result: `unknown tool ${name}`, isError: true };
}
