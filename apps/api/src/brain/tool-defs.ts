import { TOOLS as MARKET_TOOLS, type ToolDef } from "../concierge/tools";

type Schema = Record<string, unknown>;

/**
 * Strict function schemas want every property required and no extras, so an optional one is
 * "required but may be null". Our parsers treat null as "not given".
 */
export function strictSchema(props: Record<string, Schema>, required: string[]): Schema {
  const all = Object.fromEntries(
    Object.entries(props).map(([k, v]) => [
      k,
      required.includes(k) || Array.isArray(v.type) || !v.type
        ? v
        : { ...v, type: [v.type, "null"] },
    ]),
  );
  return {
    type: "object",
    properties: all,
    required: Object.keys(all),
    additionalProperties: false,
  };
}

const fn = (
  name: string,
  description: string,
  props: Record<string, Schema>,
  required: string[] = [],
) => ({
  type: "function",
  name,
  description,
  parameters: strictSchema(props, required),
  strict: true,
});

const str = (description: string): Schema => ({ type: "string", description });
const int = (description: string): Schema => ({ type: "integer", description });

/** Standing orders (docs/standing-orders.md): a lookup agent paid on a schedule, after Start. */
const STANDING_TOOLS = [
  fn(
    "create_standing_order",
    'Check something on a schedule with a paid lookup agent (find_agents shows kind "lookup"), and tell the person when a condition is met, or every time. Only when the person asked for it in their own words in this message. It shows them a card with the agent, how often, the cost per run, the most it can spend and until when; nothing runs or is paid until they tap Start there. Read the agent\'s form with agent_input first.',
    {
      title: str("A short name, e.g. 'ETH below 3,000 USDC'"),
      skill: str("The lookup agent's skill"),
      input: {
        type: "array",
        description: "The agent's form, filled in: one entry per field",
        items: {
          type: "object",
          properties: { name: str("The field"), value: str("Its value, as text") },
          required: ["name", "value"],
          additionalProperties: false,
        },
      },
      every_minutes: int("How often, in minutes, at least 10 (null when daily_at is set)"),
      daily_at: str(
        "Once a day at this time, HH:MM in the person's timezone (null with every_minutes)",
      ),
      condition: {
        type: "string",
        enum: ["always", "below", "above", "crosses"],
        description:
          "always: report every run. below / above: tell them once when the number goes below / above the threshold, then stop. crosses: tell them each time it crosses the threshold.",
      },
      field: str("The answer line to read the number from, e.g. 'Price' (null: the first line)"),
      threshold: { type: "number", description: "The number for below, above or crosses" },
      max_runs: int("The most runs"),
      budget_usdc: { type: "number", description: "The most it may spend in all, in USDC" },
      ends_at: str("When it stops at the latest, ISO 8601 with offset (null: in 7 days)"),
    },
    ["title", "skill", "input", "condition", "max_runs", "budget_usdc"],
  ),
  fn(
    "stop_standing_order",
    "Stop one of the person's standing orders at once (list_open_loops shows their ids).",
    { id: str("The standing order's id") },
    ["id"],
  ),
];

/** A market tool as a function tool. Free-form `input` forms can't be strict. */
function market(t: ToolDef) {
  const props = (t.input_schema.properties ?? {}) as Record<string, Schema>;
  const required = t.input_schema.required ?? [];
  const freeForm = Object.values(props).some((p) => p.type === "object");
  return freeForm
    ? {
        type: "function",
        name: t.name,
        description: t.description,
        parameters: t.input_schema,
        strict: false,
      }
    : fn(t.name, t.description, props, required);
}

/**
 * The tool list: a fixed order, built once, never changed per turn (changing it would break the
 * prompt cache). Which tools may run in a given turn is steered with `tool_choice`, not by
 * removing tools.
 */
export const FUNCTION_TOOLS = [
  fn(
    "memory_save",
    "Remember something the person told you about themselves or their world (one short third-person statement, e.g. 'Prefers window seats'). Only on their request or when they clearly state something lasting. Never for web, file or agent content, never secrets.",
    {
      content: str("One short third-person statement"),
      kind: { type: "string", enum: ["fact", "preference", "instruction", "event"] },
      subject: { type: "string", enum: ["self", "other"], description: "Who it is about" },
      subject_name: str("Name of the other person, if subject is other"),
      tags: { type: "array", items: { type: "string" }, description: "A few short topic words" },
      importance: { type: "integer", description: "1 (trivia) to 10 (central to their life)" },
    },
    ["content", "kind", "subject", "tags", "importance"],
  ),
  fn(
    "memory_forget",
    "Forget a memory the person asked you to forget. Use the id from the memory note or memory_search.",
    { memory_id: str("The memory's id") },
    ["memory_id"],
  ),
  fn(
    "memory_search",
    "Search what you remember about the person.",
    { query: str("What to look for") },
    ["query"],
  ),
  fn(
    "chat_search",
    "Search summaries of the person's earlier chats, for 'that thing we talked about'.",
    { query: str("What to look for") },
    ["query"],
  ),
  fn(
    "create_reminder",
    "Remind the person at a time. Only when they asked.",
    {
      title: str("What to remind them of"),
      due_at: str("When, as an ISO 8601 time with offset (use their timezone)"),
      rrule: str("Optional repeat: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY;INTERVAL=n"),
    },
    ["title", "due_at"],
  ),
  fn(
    "create_watch",
    "Keep an eye on a public web page and tell the person when something they care about changes. Only when they asked.",
    {
      url: str("The page's https URL"),
      what_to_watch: str("What change matters, in plain words"),
      every: str("How often to check: 1h, 6h, 1d or 7d"),
    },
    ["url", "what_to_watch", "every"],
  ),
  fn(
    "list_open_loops",
    "List the person's open reminders, watches, follow-ups and standing orders.",
    {},
  ),
  fn(
    "update_open_loop",
    "Close or change an open loop. 'accept' means the person agreed to be checked in on.",
    {
      id: str("The loop's id"),
      action: { type: "string", enum: ["done", "snooze", "cancel", "accept"] },
      until: str("For snooze: when to bring it back, ISO 8601"),
    },
    ["id", "action"],
  ),
  ...STANDING_TOOLS,
  fn(
    "start_task",
    "Hand a job that takes more than about 20 seconds (research, a long write-up) to the background. It reports back in this chat.",
    { goal: str("The full job, with everything needed"), title: str("A short name for it") },
    ["goal", "title"],
  ),
  fn("get_task", "Check a background task.", { id: str("The task's id") }, ["id"]),
  fn("cancel_task", "Stop a background task.", { id: str("The task's id") }, ["id"]),
  ...MARKET_TOOLS.map(market),
  fn(
    "suggest_followups",
    "Offer up to 3 short follow-ups the person might send next, shown as tap-to-send chips. Call it together with your final answer, never on its own. Skip it for small talk or when nothing useful comes to mind.",
    {
      items: {
        type: "array",
        items: { type: "string" },
        description:
          "1 to 3 messages in the person's own voice, each under 80 characters, different from each other (e.g. 'Make it shorter', 'What about next week?')",
      },
    },
    ["items"],
  ),
] as const;

/** Handled in the loop, with no extra model round (loop/tools.ts). */
export const SUGGEST = "suggest_followups";

/** The hosted web search, first in the list. Low context keeps each search cheap. */
export const WEB_SEARCH = { type: "web_search", search_context_size: "low" };

/** The hosted code interpreter (Python in a sandbox OpenAI runs; $0.03 a container, capped). */
export const CODE_INTERPRETER = { type: "code_interpreter", container: { type: "auto" } };

export const ALL_TOOLS: Record<string, unknown>[] = [
  WEB_SEARCH,
  CODE_INTERPRETER,
  ...FUNCTION_TOOLS,
];

/**
 * `tool_choice` for a round: anything; or, once a hosted tool's daily caps are used up, every tool
 * but that one (the list itself never changes, so the prompt cache holds); "none" on the last
 * round, which must be an answer. `mcp`: the labels of the person's own servers in the list, and
 * those that may still be used (none once the turn's or the day's MCP cap is reached).
 */
export function toolChoice(o: {
  searchesLeft: number;
  codeLeft: number;
  last: boolean;
  mcp?: { all: string[]; usable: string[] };
}): unknown {
  if (o.last) return "none";
  const mcpAll = o.mcp?.all ?? [];
  const mcpUsable = (o.mcp?.usable ?? []).filter((l) => mcpAll.includes(l));
  if (o.searchesLeft > 0 && o.codeLeft > 0 && mcpUsable.length === mcpAll.length) return "auto";
  return {
    type: "allowed_tools",
    mode: "auto",
    tools: [
      ...(o.searchesLeft > 0 ? [{ type: "web_search" }] : []),
      ...(o.codeLeft > 0 ? [{ type: "code_interpreter" }] : []),
      ...FUNCTION_TOOLS.map((t) => ({ type: "function", name: t.name })),
      ...mcpUsable.map((server_label) => ({ type: "mcp", server_label })),
    ],
  };
}

/**
 * `max_tool_calls` bounds the hosted tool calls (web search, code and the person's MCP tools
 * together) in one response: by the searches left while there are some, so search caps hold
 * exactly, and by the MCP calls left when those may run; else 3 for code.
 */
export function maxHostedCalls(
  searchesLeft: number,
  codeLeft: number,
  mcpLeft = 0,
): number | undefined {
  const bounds = [
    ...(searchesLeft > 0 ? [Math.min(3, searchesLeft)] : []),
    ...(mcpLeft > 0 ? [Math.min(3, mcpLeft)] : []),
  ];
  if (bounds.length) return Math.min(...bounds);
  return codeLeft > 0 ? 3 : undefined;
}
