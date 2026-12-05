import type { Item, LunaRequest, LunaResponse } from "./types";

export const devItem = (text: string): Item => ({
  type: "message",
  role: "developer",
  content: [{ type: "input_text", text }],
});

export const userText = (text: string): Item => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
});

type Part = {
  type?: string;
  text?: string;
  annotations?: { type?: string; url?: string; title?: string }[];
};

/** The words in an assistant message item. */
export function messageText(item: Item): string {
  if (item.type !== "message" || item.role !== "assistant") return "";
  return ((item.content as Part[] | undefined) ?? [])
    .filter((p) => p.type === "output_text")
    .map((p) => p.text ?? "")
    .join("");
}

export const textOf = (r: LunaResponse) => r.output.map(messageText).join("\n\n").trim();

/** The pages an answer cited (https only), in order, once each. */
export function citations(items: Item[]): { url: string; title: string }[] {
  const seen = new Map<string, string>();
  for (const it of items)
    for (const p of (it.type === "message" ? (it.content as Part[]) : []) ?? [])
      for (const a of p.annotations ?? [])
        if (a.type === "url_citation" && a.url?.startsWith("https://") && !seen.has(a.url))
          seen.set(a.url, a.title || new URL(a.url).hostname);
  return [...seen].map(([url, title]) => ({ url, title }));
}

export const searchCount = (r: LunaResponse) =>
  r.output.filter((i) => i.type === "web_search_call").length;

/** A call that never got an answer (the reply was cut off) would break the next replay. */
export function closeDanglingCalls(items: Item[]): Item[] {
  const answered = new Set(
    items.filter((i) => i.type === "function_call_output").map((i) => i.call_id),
  );
  const extra = items
    .filter((i) => i.type === "function_call" && !answered.has(i.call_id))
    .map((i): Item => ({ type: "function_call_output", call_id: i.call_id, output: "(not run)" }));
  return [...items, ...extra];
}

/** A request for a one-shot structured answer (extraction, gating): JSON matching `schema`. */
export function structured(
  instructions: string,
  input: string,
  name: string,
  schema: Record<string, unknown>,
  maxOutputTokens = 900,
): LunaRequest {
  return {
    instructions,
    input: [userText(input)],
    reasoning: { effort: "low" },
    max_output_tokens: maxOutputTokens,
    text: { format: { type: "json_schema", name, strict: true, schema } },
    store: false,
  };
}

/** Parses a structured answer; null if the model didn't return valid JSON. */
export function jsonOf<T>(r: LunaResponse): T | null {
  try {
    return JSON.parse(textOf(r)) as T;
  } catch {
    return null;
  }
}

/** Object schema where every property is required (what Structured Outputs wants). */
export const obj = (props: Record<string, unknown>) => ({
  type: "object",
  properties: props,
  required: Object.keys(props),
  additionalProperties: false,
});
export const nullable = (type: string) => ({ type: [type, "null"] });
