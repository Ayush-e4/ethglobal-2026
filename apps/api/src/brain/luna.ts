import OpenAI from "openai";
import { EMBEDDING_MODEL, MODEL } from "./config";
import type { Luna, LunaEvent, LunaRequest, LunaResponse } from "./types";

/** The loose shape of the stream events we read (the SDK's own union is much bigger). */
interface RawEvent {
  type: string;
  delta?: string;
  item?: { type?: string };
  response?: LunaResponse & { error?: { message?: string } };
}

/**
 * The real OpenAI client, behind the small `Luna` interface. This is the only place the model
 * name is attached to a request. Built lazily: without OPENAI_API_KEY the app still starts, and
 * a chat reply says why it can't answer.
 */
export function openAiLuna(client?: OpenAI): Luna {
  let c = client;
  const api = () => {
    if (!c) {
      if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
      c = new OpenAI();
    }
    return c;
  };
  const body = (req: LunaRequest) => ({ ...req, model: MODEL }) as never;
  return {
    async *stream(req, signal): AsyncGenerator<LunaEvent> {
      const events = (await api().responses.create(
        { ...(body(req) as object), stream: true } as never,
        { signal },
      )) as unknown as AsyncIterable<RawEvent>;
      for await (const e of events) {
        if (e.type === "response.output_text.delta" && e.delta)
          yield { type: "text", delta: e.delta };
        else if (e.type === "response.output_item.added" && e.item?.type === "web_search_call")
          yield { type: "search" };
        else if (e.type === "response.completed" || e.type === "response.incomplete") {
          if (e.response) yield { type: "done", response: e.response };
        } else if (e.type === "response.failed")
          throw new Error(e.response?.error?.message ?? "the model failed");
        else if (e.type === "error") throw new Error("the model stream failed");
      }
    },
    async complete(req) {
      return (await api().responses.create(body(req))) as unknown as LunaResponse;
    },
    async embed(texts) {
      const res = await api().embeddings.create({ model: EMBEDDING_MODEL, input: texts });
      return res.data.map((d) => d.embedding);
    },
  };
}
