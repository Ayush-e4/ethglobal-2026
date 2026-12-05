import { z } from "zod";

/** Scout's own inference: OpenAI's Responses API, and only this model. */
export const MODEL = "gpt-6-luna";

export interface Inference {
  text: string;
  usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number };
}

export interface Luna {
  respond(req: {
    instructions: string;
    input: string;
    maxOutputTokens: number;
  }): Promise<Inference>;
}

const Reply = z.object({
  output: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
      }),
    )
    .default([]),
  usage: z
    .object({
      input_tokens: z.number().default(0),
      output_tokens: z.number().default(0),
      input_tokens_details: z.object({ cached_tokens: z.number().default(0) }).optional(),
    })
    .default({ input_tokens: 0, output_tokens: 0 }),
});

/**
 * Calls the Responses API with Scout's own key (OPENAI_API_KEY). Usage comes back with every
 * answer: input counted without its cached part, so cost = input×$0.10 + cached×$0.01 +
 * output×$0.50 per million (inferenceCostUnits).
 */
export function openAiLuna(apiKey: string | undefined, fetchImpl: typeof fetch = fetch): Luna {
  return {
    async respond(req) {
      if (!apiKey) throw new Error("OPENAI_API_KEY is not set: Scout can't pay for inference");
      const res = await fetchImpl("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: MODEL,
          instructions: req.instructions,
          input: req.input,
          max_output_tokens: req.maxOutputTokens,
          reasoning: { effort: "low" }, // short, structured work: little thinking needed
          store: false,
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`the model answered HTTP ${res.status}`);
      const r = Reply.parse(await res.json());
      const cached = r.usage.input_tokens_details?.cached_tokens ?? 0;
      return {
        text: r.output
          .flatMap((o) => o.content ?? [])
          .filter((c) => c.type === "output_text")
          .map((c) => c.text ?? "")
          .join("")
          .trim(),
        usage: {
          inputTokens: Math.max(0, r.usage.input_tokens - cached),
          cachedInputTokens: cached,
          outputTokens: r.usage.output_tokens,
        },
      };
    },
  };
}
