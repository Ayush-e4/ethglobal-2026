/**
 * What the app shows while a tool runs: a short label ("Checking the market") and, where it helps,
 * a detail (the need, the skill, the search query). Details are clipped and masked: never a
 * secret, never a whole message, never what was saved to memory.
 */

const LABEL: Record<string, string> = {
  find_agents: "Checking the market",
  agent_profile: "Checking the agent's ENS name",
  agent_input: "Reading what the agents need",
  get_quotes: "Asking agents for firm prices",
  hire: "Paying the agent into escrow",
  ask_agent: "Asking the agent",
  web_search: "Searching the web",
  code_interpreter: "Running code",
  memory_save: "Saving that",
  memory_forget: "Forgetting that",
  memory_search: "Checking what I remember",
  chat_search: "Looking back through our chats",
  create_reminder: "Setting a reminder",
  create_watch: "Setting up a watch",
  list_open_loops: "Checking your reminders",
  update_open_loop: "Updating that",
  start_task: "Starting that in the background",
  get_task: "Checking the task",
  cancel_task: "Stopping the task",
  create_standing_order: "Setting up a standing order",
  stop_standing_order: "Stopping the standing order",
};

/**
 * Collapses whitespace, masks email addresses and runs of 8+ digits (card, account and phone
 * numbers; dates and years stay), and clips to 80 characters.
 */
export function safeDetail(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw
    .replace(/\s+/g, " ")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "…")
    .replace(/\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{1,7}/g, "…") // card numbers, with dashes too
    .replace(/(?:\d ?){8,}/g, "… ")
    .trim();
  if (!s) return undefined;
  return s.length > 80 ? `${s.slice(0, 79).trimEnd()}…` : s;
}

const host = (url: unknown) => {
  try {
    return typeof url === "string" ? new URL(url).hostname : undefined;
  } catch {
    return undefined;
  }
};

/** The status event for a function call; `agentName` maps a market skill to its agent's name. */
export function statusFor(
  name: string,
  rawArgs: string,
  agentName: (skill: string) => string | undefined = () => undefined,
): { label: string; detail?: string } {
  let a: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawArgs || "{}");
    if (parsed && typeof parsed === "object") a = parsed;
  } catch {
    // A label without a detail.
  }
  const label = LABEL[name] ?? "Working";
  let detail: string | undefined;
  switch (name) {
    case "find_agents":
      detail = safeDetail(a.name ?? a.need ?? a.skill);
      break;
    case "agent_profile":
      detail = safeDetail(a.agent);
      break;
    case "agent_input":
    case "get_quotes":
      detail = safeDetail(a.skill);
      break;
    case "ask_agent": {
      const who = typeof a.skill === "string" ? agentName(a.skill) : undefined;
      return { label: who ? `Asking ${who}` : label, detail: safeDetail(a.skill) };
    }
    case "create_watch":
      detail = host(a.url);
      break;
    case "start_task":
      detail = safeDetail(a.title);
      break;
  }
  return detail ? { label, detail } : { label };
}

/** The status event for a hosted tool the model started on its own. */
export const hostedStatus = (tool: "web_search" | "code_interpreter", detail?: string) => {
  const d = safeDetail(detail);
  return { label: LABEL[tool] ?? "Working", ...(d ? { detail: d } : {}) };
};

/** A tool on the person's own MCP server: "Using <server>" + the tool, or "Connecting to <server>". */
export function mcpStatus(server: string, tool?: string): { label: string; detail?: string } {
  const who = safeDetail(server) ?? "your tool";
  if (tool === undefined) return { label: `Connecting to ${who}` };
  const d = safeDetail(tool);
  return { label: `Using ${who}`, ...(d ? { detail: d } : {}) };
}
