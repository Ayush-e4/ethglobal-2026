import { type Decision, type Driver, RULES, type StepView } from "./driver";
import type { BrowseModel } from "./model";
import type { BrowseAction, PointerAction } from "./types";

/**
 * The vision driver: OpenAI's built-in `computer` tool. The model looks at the screenshot and asks
 * for clicks, typing and scrolling by coordinates; we do them (after the guardrails), and answer
 * with the next screenshot. Stateless at OpenAI (store: false): we replay the items ourselves.
 * Opt-in (BROWSER_DRIVER=computer) until a smoke test shows gpt-6-luna drives it well; see docs.
 */

const COMPUTER_RULES = `${RULES}
You see the page only as a screenshot of a 1024x768 browser. You cannot type an address: reach pages by clicking links. When you are done, reply with a short plain-text answer and make no computer call. If you cannot do the task, reply starting with "CANNOT:" and say why.`;

const KEY_NAMES: Record<string, string> = {
  ENTER: "Enter",
  RETURN: "Enter",
  TAB: "Tab",
  ESC: "Escape",
  ESCAPE: "Escape",
  ARROWDOWN: "ArrowDown",
  DOWN: "ArrowDown",
  ARROWUP: "ArrowUp",
  UP: "ArrowUp",
  ARROWLEFT: "ArrowLeft",
  LEFT: "ArrowLeft",
  ARROWRIGHT: "ArrowRight",
  RIGHT: "ArrowRight",
  PAGEDOWN: "PageDown",
  PAGEUP: "PageUp",
  BACKSPACE: "Backspace",
  SPACE: "Space",
  HOME: "Home",
  END: "End",
  SHIFT: "Shift",
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** One computer-tool action → ours. Anything we don't allow becomes a no-op wait. */
export function toPointer(a: Record<string, unknown>): PointerAction {
  switch (a.type) {
    case "click":
    case "double_click":
      return { type: a.type, x: num(a.x), y: num(a.y) };
    case "scroll":
      return { type: "scroll", x: num(a.x), y: num(a.y), dx: num(a.scroll_x), dy: num(a.scroll_y) };
    case "type":
      return { type: "type", text: typeof a.text === "string" ? a.text : "" };
    case "keypress": {
      const keys = (Array.isArray(a.keys) ? a.keys : []).map(
        (k) => KEY_NAMES[String(k).toUpperCase()] ?? String(k),
      );
      return { type: "keypress", keys };
    }
    case "screenshot":
      return { type: "screenshot" };
    default:
      return { type: "wait" };
  }
}

interface Item extends Record<string, unknown> {
  type?: string;
}

export function computerDriver(model: BrowseModel): Driver {
  const items: Item[] = [];
  let pending: string | null = null; // the computer_call waiting for its screenshot
  const img = (shot: Buffer) => `data:image/jpeg;base64,${shot.toString("base64")}`;

  return {
    name: "computer",
    async next(view: StepView, signal): Promise<Decision> {
      if (pending) {
        items.push({
          type: "computer_call_output",
          call_id: pending,
          output: { type: "computer_screenshot", image_url: img(view.shot) },
        });
        pending = null;
      } else {
        const t = view.task;
        items.push({
          role: "user",
          content: [
            {
              type: "input_text",
              text: [
                `GOAL (from the buyer): ${t.goal}`,
                t.data ? `BUYER'S DETAILS (use only if a form needs them): ${t.data}` : "",
                `ALLOWED SITES: ${t.domains.join(", ")}`,
                `You have at most ${view.maxSteps} steps.`,
              ]
                .filter(Boolean)
                .join("\n"),
            },
            { type: "input_image", image_url: img(view.shot), detail: "high" },
          ],
        });
      }
      const r = await model.respond(
        {
          instructions: COMPUTER_RULES,
          input: items,
          tools: [{ type: "computer" }],
          maxOutputTokens: 1500,
          replayable: true,
        },
        signal,
      );
      items.push(...(r.output as Item[]));
      const tokens = r.usage.input + r.usage.output;
      const call = r.output.find((o) => o.type === "computer_call") as
        | (Item & {
            call_id?: string;
            actions?: Record<string, unknown>[];
            action?: Record<string, unknown>;
            pending_safety_checks?: unknown[];
          })
        | undefined;
      if (call?.call_id) {
        // We never click "I accept" for the model: a safety check goes back to the buyer.
        if (call.pending_safety_checks?.length)
          return {
            tokens,
            actions: [
              { kind: "handback", reason: "the model raised a safety check, which needs a person" },
            ],
          };
        pending = call.call_id;
        const list = call.actions ?? (call.action ? [call.action] : []);
        const actions: BrowseAction[] = list.map((a) => ({
          kind: "pointer",
          action: toPointer(a),
        }));
        return {
          tokens,
          actions: actions.length ? actions : [{ kind: "pointer", action: { type: "screenshot" } }],
        };
      }
      const text = r.output
        .filter((o) => o.type === "message")
        .flatMap((o) => (o.content as { text?: string }[]) ?? [])
        .map((c) => c.text ?? "")
        .join("\n")
        .trim();
      if (/^CANNOT:/i.test(text))
        return {
          tokens,
          actions: [
            {
              kind: "handback",
              reason: text.slice(7).trim().slice(0, 300) || "it could not be done",
            },
          ],
        };
      return {
        tokens,
        actions: [
          { kind: "done", success: text.length > 0, result: text.slice(0, 2000) || "no answer" },
        ],
      };
    },
  };
}
