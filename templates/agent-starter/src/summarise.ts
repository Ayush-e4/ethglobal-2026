/**
 * The work: boil a short text down to a few bullet points.
 *
 * With OPENAI_API_KEY set it asks a model; without it (or if the model fails) it falls back to a
 * plain extractive summary: the sentences whose words come up most, in their original order.
 * Either way the agent always delivers, so a job never hangs on an optional key.
 */
const STOP = new Set(
  "a an and are as at be by for from has have in is it its of on or that the this to was were will with".split(
    " ",
  ),
);

export function sentences(text: string): string[] {
  return (text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]*/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

/** The `n` highest-scoring sentences, kept in the order they were written. */
export function extractive(text: string, n: number): string[] {
  const all = sentences(text);
  const words = (s: string) =>
    s
      .toLowerCase()
      .match(/[a-z0-9']+/g)
      ?.filter((w) => !STOP.has(w)) ?? [];
  const freq = new Map<string, number>();
  for (const s of all) for (const w of words(s)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const score = (s: string) => {
    const w = words(s);
    return w.length ? w.reduce((t, x) => t + (freq.get(x) ?? 0), 0) / Math.sqrt(w.length) : 0;
  };
  const top = new Set(
    all
      .map((s, i) => ({ i, v: score(s) }))
      .sort((a, b) => b.v - a.v || a.i - b.i)
      .slice(0, n)
      .map((x) => x.i),
  );
  return all.filter((_, i) => top.has(i));
}

type Fetch = typeof fetch;

/** One call to OpenAI's Responses API. Returns null if the call fails (then the fallback runs). */
async function viaModel(text: string, n: number, key: string, fetchImpl: Fetch) {
  try {
    const res = await fetchImpl("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
        store: false, // nothing about the text is kept at OpenAI
        instructions: `Summarise the user's text in exactly ${n} short bullet points, one per line, each starting with "- ". Use only what the text says.`,
        input: text,
        max_output_tokens: 400,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      output?: { content?: { type: string; text?: string }[] }[];
    };
    const out = json.output
      ?.flatMap((o) => o.content ?? [])
      .map((c) => (c.type === "output_text" ? c.text : ""))
      .join("");
    const bullets = (out ?? "")
      .split("\n")
      .map((l) => l.replace(/^[-*•]\s*/, "").trim())
      .filter(Boolean);
    return bullets.length ? bullets.slice(0, n) : null;
  } catch {
    return null;
  }
}

export async function summarise(
  text: string,
  bullets: number,
  o: { openAiKey?: string; fetchImpl?: Fetch } = {},
): Promise<string> {
  const n = Math.max(1, Math.min(5, Math.trunc(bullets) || 3));
  const picked =
    (o.openAiKey ? await viaModel(text, n, o.openAiKey, o.fetchImpl ?? fetch) : null) ??
    extractive(text, n);
  if (!picked.length) throw new Error("there was nothing to summarise"); // the fee is refunded
  return picked.map((b) => `- ${b}`).join("\n");
}
