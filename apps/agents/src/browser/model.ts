import OpenAI from "openai";

/** The one model, here and nowhere else in this agent (the whole project runs on it). */
export const MODEL = "gpt-6-luna";

export interface ModelUsage {
  input: number;
  output: number;
}
export interface ModelRequest {
  instructions: string;
  input: unknown[]; // Responses API input items
  tools: unknown[];
  maxOutputTokens: number;
  /** Ask for reasoning items we can replay (stateless: nothing is stored at OpenAI). */
  replayable?: boolean;
}
export interface ModelReply {
  output: Record<string, unknown>[]; // the response's output items
  usage: ModelUsage;
}

/** The Responses API behind a small interface, so tests (and drivers) use a fake. */
export interface BrowseModel {
  respond(req: ModelRequest, signal?: AbortSignal): Promise<ModelReply>;
}

/** The real thing. Built lazily: without OPENAI_API_KEY a job fails (and refunds) with that reason. */
export function openAiModel(apiKey?: string, client?: OpenAI): BrowseModel {
  let c = client;
  return {
    async respond(req, signal) {
      if (!c) {
        if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
        c = new OpenAI({ apiKey });
      }
      const res = await c.responses.create(
        {
          model: MODEL,
          instructions: req.instructions,
          input: req.input,
          tools: req.tools,
          store: false, // nothing about the page or the buyer is kept at OpenAI
          max_output_tokens: req.maxOutputTokens,
          reasoning: { effort: "low" },
          parallel_tool_calls: false,
          ...(req.replayable ? { include: ["reasoning.encrypted_content"] } : {}),
        } as never,
        { signal },
      );
      const r = res as unknown as {
        output: Record<string, unknown>[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      return {
        output: r.output ?? [],
        usage: { input: r.usage?.input_tokens ?? 0, output: r.usage?.output_tokens ?? 0 },
      };
    },
  };
}
