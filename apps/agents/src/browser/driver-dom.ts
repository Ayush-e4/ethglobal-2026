import { type Decision, type Driver, RULES, type StepView } from "./driver";
import type { BrowseModel } from "./model";
import type { BrowseAction, PageElement } from "./types";

const tool = (name: string, description: string, properties: Record<string, unknown>) => ({
  type: "function",
  name,
  description,
  strict: true,
  parameters: {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
});
const S = { type: "string" };

/** The actions the model may ask for. Clicks and typing go by the numbers in the page list. */
export const DOM_TOOLS = [
  tool("click", "Click an element from the list, by its ref (e.g. e12).", { ref: S }),
  tool("type", "Type text into an input or textarea from the list, replacing what is there.", {
    ref: S,
    text: S,
  }),
  tool("select", "Choose an option in a select element, by the option's text.", {
    ref: S,
    value: S,
  }),
  tool("press", "Press a key: Enter, Tab, Escape, ArrowDown, ArrowUp, PageDown, PageUp.", {
    key: S,
  }),
  tool("scroll", "Scroll the page.", { direction: { type: "string", enum: ["up", "down"] } }),
  tool("navigate", "Open an address on one of the allowed sites.", { url: S }),
  tool("extract", "Write down a fact you found, to report at the end.", { label: S, value: S }),
  tool("done", "Finish with the answer, or say it could not be done.", {
    success: { type: "boolean" },
    result: S,
  }),
  tool("handback", "Stop and give the task back to the buyer, saying exactly why.", { reason: S }),
];

const line = (e: PageElement) => {
  const bits = [`[${e.ref}] ${e.role}`];
  if (e.type && e.type !== "submit") bits.push(`(${e.type})`);
  bits.push(JSON.stringify(e.name));
  if (e.value) bits.push(`value=${JSON.stringify(e.value)}`);
  if (e.checked !== undefined) bits.push(e.checked ? "checked" : "unchecked");
  if (e.options) bits.push(`options=${JSON.stringify(e.options.slice(0, 12))}`);
  if (e.href) bits.push(`-> ${e.href}`);
  if (e.disabled) bits.push("disabled");
  if (e.sensitive) bits.push("[secret field: never type here]");
  if (e.submits) bits.push("[sends something: needs the buyer's yes]");
  return bits.join(" ");
};

/** The step's prompt: the buyer's task (trusted), then the page (untrusted, fenced). */
export function domPrompt(v: StepView): string {
  const t = v.task;
  const els = v.facts.elements;
  return [
    `GOAL (from the buyer): ${t.goal}`,
    t.data ? `BUYER'S DETAILS (use only if a form needs them): ${t.data}` : "",
    `ALLOWED SITES: ${t.domains.join(", ")}`,
    `Submitting forms: ${t.allowSubmit ? "the buyer allowed it when the task needs it" : "ask-first (the system asks the buyer)"}`,
    `STEP ${v.step} of ${v.maxSteps}.`,
    v.findings.length
      ? `FOUND SO FAR:\n${v.findings.map((f) => `- ${f.label}: ${f.value}`).join("\n")}`
      : "",
    v.history.length ? `WHAT YOU DID:\n${v.history.slice(-12).join("\n")}` : "",
    '<page untrusted="true">',
    `url: ${v.facts.url}`,
    `title: ${v.facts.title}`,
    `visible text: ${v.facts.text.slice(0, 2500)}`,
    `elements (${els.length}):`,
    ...els.map(line),
    "</page>",
    "Pick the next action by calling a function.",
  ]
    .filter(Boolean)
    .join("\n");
}

type Call = { type: string; name?: string; arguments?: string };
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Turns the model's function call into an action (or null if it made no sense). */
export function parseCall(c: Call): BrowseAction | null {
  let a: Record<string, unknown>;
  try {
    a = JSON.parse(c.arguments ?? "{}");
  } catch {
    return null;
  }
  switch (c.name) {
    case "click":
      return { kind: "click", ref: str(a.ref) };
    case "type":
      return { kind: "type", ref: str(a.ref), text: str(a.text) };
    case "select":
      return { kind: "select", ref: str(a.ref), value: str(a.value) };
    case "press":
      return { kind: "press", key: str(a.key) };
    case "scroll":
      return { kind: "scroll", direction: a.direction === "up" ? "up" : "down" };
    case "navigate":
      return { kind: "navigate", url: str(a.url) };
    case "extract":
      return {
        kind: "extract",
        label: str(a.label).slice(0, 60),
        value: str(a.value).slice(0, 300),
      };
    case "done":
      return { kind: "done", success: a.success === true, result: str(a.result).slice(0, 2000) };
    case "handback":
      return { kind: "handback", reason: str(a.reason).slice(0, 300) };
    default:
      return null;
  }
}

/** The cheap, steady driver: no screenshots, one compact snapshot and a function call per step. */
export function domDriver(model: BrowseModel): Driver {
  return {
    name: "dom",
    async next(view, signal): Promise<Decision> {
      const r = await model.respond(
        {
          instructions: RULES,
          input: [{ role: "user", content: domPrompt(view) }],
          tools: DOM_TOOLS,
          maxOutputTokens: 700,
        },
        signal,
      );
      const call = r.output.find((o) => o.type === "function_call") as Call | undefined;
      const action = call ? parseCall(call) : null;
      return {
        tokens: r.usage.input + r.usage.output,
        actions: action
          ? [action]
          : [{ kind: "handback", reason: "the model gave no usable action" }],
      };
    },
  };
}
