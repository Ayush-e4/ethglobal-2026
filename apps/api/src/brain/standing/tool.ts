import { checkForm, formatUsdc, parseUsdc } from "@app/shared";
import { z } from "zod";
import { chooseLookup } from "../../concierge/lookup-pick";
import type { BrainDeps, Turn } from "../deps";
import { getSettings, zoneOf } from "../settings";
import type { Outcome } from "../tools-run";
import { orderCard } from "./store";

const Create = z.object({
  title: z.string().min(1).max(140),
  skill: z.string().regex(/^[a-z0-9_.-]{1,64}$/),
  input: z.array(z.object({ name: z.string().min(1).max(64), value: z.string().max(300) })).max(20),
  every_minutes: z.number().int().optional(),
  daily_at: z.string().optional(),
  condition: z.enum(["always", "below", "above", "crosses"]),
  field: z.string().max(40).optional(),
  threshold: z.number().optional(),
  max_runs: z.number().int(),
  budget_usdc: z.number().positive().max(1000),
  ends_at: z.string().optional(),
});
const Stop = z.object({ id: z.string().uuid() });

const NOT_FROM_READING =
  "Not done: this reply read the web, a file or a connected tool, and a standing order spends money, so it waits for the person's own request. Ask them to confirm in their next message.";
const hasOffset = (s: string) => /(Z|[+-]\d{2}:?\d{2})$/i.test(s.trim());

/**
 * create_standing_order and stop_standing_order. Creating only proposes: the card asks the person
 * to tap Start, and nothing runs or is paid before that. Like `hire`, it is refused in a reply that
 * read the web, a file or a connected tool, so outside text can't set one up.
 */
export async function standingTool(
  d: BrainDeps,
  t: Turn,
  name: string,
  args: unknown,
): Promise<Outcome> {
  const kit = d.standing;
  if (!kit) return { result: "Standing orders aren't available here.", isError: true };
  if (name === "stop_standing_order") {
    const p = Stop.safeParse(args);
    if (!p.success) return { result: "invalid input: give the standing order's id", isError: true };
    const o = await kit.store.stop(t.user.id, p.data.id);
    if (!o) return { result: "No such standing order.", isError: true };
    return {
      result: `Stopped: ${o.title} (${o.runs} runs, ${formatUsdc(o.spentUnits)} USDC spent).`,
    };
  }
  if (t.readWeb) return { result: NOT_FROM_READING, isError: true };
  const p = Create.safeParse(args);
  if (!p.success)
    return {
      result:
        "invalid input: give title, skill, input, every_minutes or daily_at, condition, max_runs and budget_usdc",
      isError: true,
    };
  const a = p.data;
  if (a.ends_at && !hasOffset(a.ends_at))
    return { result: "invalid input: ends_at needs a UTC offset", isError: true };
  // The same pick as ask_agent (fee per answer, record, trust); the order then stays with it.
  const pick = await chooseLookup(d.market, a.skill);
  if ("result" in pick)
    return {
      result: `${pick.result} Standing orders work with lookup agents (find_agents shows kind "lookup").`,
      isError: true,
    };
  const { agent } = pick;
  if (!agent.form) return { result: `${agent.name} has no form to fill.`, isError: true };
  const filled = checkForm(agent.form, Object.fromEntries(a.input.map((f) => [f.name, f.value])), {
    coerce: true,
  });
  if (!filled.ok) return { result: `Not set up: ${filled.problems.join("; ")}.`, isError: true };
  let budget: bigint;
  try {
    budget = parseUsdc(a.budget_usdc.toFixed(6));
  } catch {
    return { result: "invalid input: budget_usdc", isError: true };
  }
  const settings = await getSettings(d.db, t.user.id);
  const made = await kit.store.propose(t.user.id, t.chatId, {
    title: a.title,
    agent,
    input: filled.values,
    everyMinutes: a.every_minutes ?? null,
    dailyAt: a.daily_at ?? null,
    timezone: zoneOf(settings),
    condition: {
      kind: a.condition,
      field: a.field?.trim() || null,
      threshold: a.threshold ?? null,
    },
    maxRuns: a.max_runs,
    budgetUnits: budget,
    endsAt: a.ends_at ? new Date(a.ends_at) : null,
  });
  if ("error" in made) return { result: `Not set up: ${made.error}.`, isError: true };
  return {
    result: `Proposed (id ${made.id}); the card shows the person the agent (${made.agentName}), how often, ${formatUsdc(made.feeUnits)} USDC a run, at most ${formatUsdc(made.budgetUnits)} USDC in all, until ${made.endsAt.toISOString()}. Nothing runs or is paid until they tap Start on the card: say so in a line, and don't say it is running.`,
    card: orderCard(made),
  };
}
