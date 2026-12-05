import { createHash } from "node:crypto";
import type { Card, ChatFile, ChatImage } from "@app/shared";
import { and, eq, gt, sql } from "drizzle-orm";
import { chatStore } from "../chats/store";
import { chats, messages } from "../db/schema";
import { isTrivial, profileItem, retrieve, turnContextItem } from "./context";
import type { BrainDeps, Turn } from "./deps";
import { replay } from "./history";
import { INSTRUCTIONS } from "./instructions";
import { citations, closeDanglingCalls, searchCount, userText } from "./items";
import { marketNote } from "./market-note";
import { getSettings } from "./settings";
import { ALL_TOOLS, toolChoice } from "./tool-defs";
import { callTool } from "./tools-run";
import type { Concierge, ConciergeInput, Item, LunaRequest, LunaResponse } from "./types";
import { capState, recordUsage } from "./usage";

const STATUS: Record<string, string> = {
  find_agents: "Looking at the market",
  agent_profile: "Checking the agent's ENS name",
  agent_input: "Reading what the agents need",
  get_quotes: "Asking agents for firm prices",
  hire: "Paying the agent into escrow",
  ask_agent: "Asking the agent",
  web_search: "Searching the web",
  memory_save: "Saving that",
  memory_search: "Checking what I remember",
  chat_search: "Looking back through our chats",
  start_task: "Starting that in the background",
};

const OVER_CAP = "You've reached today's message limit. It resets tomorrow (UTC); I'll be here.";

/** The user's turn as the model reads it: photos and a file first, then the words. */
function userItem(text: string, images: ChatImage[], files: ChatFile[]): Item {
  const parts: Record<string, unknown>[] = [
    ...images.map((i) => ({
      type: "input_image",
      image_url: `data:${i.mediaType};base64,${i.data}`,
    })),
    ...files.map((f) => ({
      type: "input_file",
      filename: f.name,
      file_data: `data:${f.mediaType};base64,${f.data}`,
    })),
    {
      type: "input_text",
      text: text || "(The user sent this without a message: say what it is and how you can help.)",
    },
  ];
  return { type: "message", role: "user", content: parts };
}

/**
 * What we keep of the user's turn: the words, with a note instead of the bytes (a photo or PDF is
 * megabytes, and what the reply said about it is what the model knows of it next turn).
 */
function savedUserItem(text: string, images: ChatImage[], files: ChatFile[]): Item {
  const notes = [
    images.length
      ? `[the user sent ${images.length} photo${images.length === 1 ? "" : "s"} with this message: what your reply said about them is what you know of them now]`
      : "",
    ...files.map(
      (f) =>
        `[the user sent the file "${f.name}": what your reply said about it is what you know of it now]`,
    ),
  ].filter(Boolean);
  return userText([text, ...notes].filter(Boolean).join("\n\n") || "(no text)");
}

/**
 * The assistant: one chat turn on the Responses API. Postgres holds the transcript (store:false),
 * so each turn rebuilds the input from saved items. The request is built to cache well: the same
 * instructions and tool list every time, per-turn context appended as a saved developer item. The
 * loop is capped (6 round-trips, low reasoning effort, 1200 output tokens), web search is capped
 * per person and per day, and every response's usage is recorded.
 */
export function lunaAssistant(d: BrainDeps): Concierge {
  const { db, luna, limits } = d;
  const store = chatStore(db);
  const onMarket = marketNote(d.market?.market);
  return async (input: ConciergeInput) => {
    const { context, text, emit } = input;
    const images = input.images ?? [];
    const files = input.files ?? [];
    const now = (d.now ?? (() => new Date()))();
    const userId = context.user.id;
    const settings = await getSettings(db, userId);
    const caps = await capState(db, userId, limits, now);
    if (caps.messageCapHit) {
      emit({ type: "text", delta: OVER_CAP });
      return { text: OVER_CAP, cards: [] };
    }

    const rows = await store.messages(context.chatId);
    const skip = input.messageId ?? (rows.at(-1)?.role === "user" ? rows.at(-1)?.id : undefined);
    const history = await replay(db, rows, skip);
    const lastAnswer =
      [...rows].reverse().find((m) => m.role === "assistant" && m.id !== skip)?.text ?? "";
    const memoryOn = settings.memoryMode === "on";
    const trivial = isTrivial(text) && images.length === 0 && files.length === 0;
    const retrieved =
      settings.memoryMode !== "off" && !trivial
        ? await retrieve({ db, luna }, userId, text, lastAnswer).catch(() => ({
            memories: [],
            summaries: [],
          }))
        : { memories: [], summaries: [] };
    await d.memories.touch(retrieved.memories.map((m) => m.id));

    const top = (await d.memories.list(userId)).slice(0, 30);
    const profile =
      settings.memoryMode !== "off" ? profileItem(settings, top) : profileItem(settings, []);
    const contextItem = await turnContextItem(
      { db, loops: d.loops },
      { userId, chatId: context.chatId, settings, retrieved, now, market: await onMarket() },
    );
    const current = userItem(text, images, files);
    // Turn order: profile, history, this turn's context note, the user's message.
    const sent: Item[] = [...(profile ? [profile] : []), ...history, contextItem, current];

    const turn: Turn = {
      user: context.user,
      chatId: context.chatId,
      messageId: input.messageId,
      emit,
      memoryOn,
      untrusted: files.length > 0,
      readWeb: files.length > 0,
      runIds: [],
    };
    const produced: Item[] = [];
    const cards: Card[] = [];
    const sources = new Map<string, string>();
    let reply = "";
    let searchesLeft = caps.searchesLeft;
    let cost = 0;
    let rounds = 0;

    for (let round = 0; round < limits.maxRounds; round++) {
      rounds++;
      const req: LunaRequest = {
        instructions: INSTRUCTIONS,
        input: [...sent, ...produced],
        tools: ALL_TOOLS,
        tool_choice: toolChoice(searchesLeft, round === limits.maxRounds - 1),
        reasoning: { effort: trivial && round === 0 ? "none" : "low" },
        max_output_tokens: limits.maxOutputTokens,
        ...(searchesLeft > 0 ? { max_tool_calls: Math.min(3, searchesLeft) } : {}),
        include: ["reasoning.encrypted_content"],
        prompt_cache_key: `chat:${context.chatId}`,
        safety_identifier: createHash("sha256").update(userId).digest("hex").slice(0, 32),
        store: false,
      };
      let response: LunaResponse | null = null;
      for await (const e of luna.stream(req, input.signal)) {
        if (e.type === "text") {
          reply += e.delta;
          emit({ type: "text", delta: e.delta });
        } else if (e.type === "search")
          emit({ type: "status", label: STATUS.web_search ?? "Working" });
        else response = e.response;
      }
      if (!response) throw new Error("the model sent no response");
      const searches = searchCount(response);
      cost += await recordUsage(
        db,
        { userId, chatId: context.chatId, purpose: "chat" },
        response.usage,
        searches,
      );
      searchesLeft = Math.max(0, searchesLeft - searches);
      if (searches > 0) {
        turn.untrusted = true;
        turn.readWeb = true;
      }
      produced.push(...response.output);
      for (const c of citations(response.output)) sources.set(c.url, c.title);

      const calls = response.output.filter((i) => i.type === "function_call");
      if (calls.length === 0 || response.status === "incomplete") break;
      const outputs = await Promise.all(
        calls.map(async (call): Promise<Item> => {
          const name = String(call.name);
          emit({ type: "status", label: STATUS[name] ?? "Working" });
          const out = await callTool(d, turn, name, String(call.arguments ?? "")).catch(() => ({
            result: "The tool failed; say so briefly and offer to try again.",
            isError: true,
            card: undefined,
          }));
          if (out.card) {
            cards.push(out.card);
            emit({ type: "card", card: out.card });
          }
          return { type: "function_call_output", call_id: call.call_id, output: out.result };
        }),
      );
      produced.push(...outputs);
      if (reply && !reply.endsWith("\n")) {
        reply += "\n\n";
        emit({ type: "text", delta: "\n\n" });
      }
    }

    if (sources.size > 0) {
      const card: Card = {
        type: "sources",
        sources: [...sources].slice(0, 8).map(([url, title]) => ({ url, title })),
      };
      cards.push(card);
      emit({ type: "card", card });
    }
    d.log(`assistant reply: ${rounds} round${rounds === 1 ? "" : "s"}, ≈ $${cost.toFixed(4)}`);
    void afterTurn(d, context.chatId, userId, settings.memoryMode);
    return {
      text: reply.trim(),
      cards,
      items: {
        user: [contextItem, savedUserItem(text, images, files)],
        assistant: closeDanglingCalls(produced),
      },
      memoryIds: retrieved.memories.map((m) => m.id),
      userMessageId: input.messageId,
      runIds: turn.runIds,
    };
  };
}

/** After a reply: schedule memory extraction (soon if six turns piled up) and the idle summary. */
async function afterTurn(d: BrainDeps, chatId: string, userId: string, mode: string) {
  if (mode === "off") return;
  try {
    const [chat] = await d.db.select().from(chats).where(eq(chats.id, chatId));
    const [{ n } = { n: 0 }] = await d.db
      .select({ n: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.chatId, chatId),
          eq(messages.role, "user"),
          chat?.memoryThrough ? gt(messages.createdAt, chat.memoryThrough) : undefined,
        ),
      );
    if (mode === "on") {
      if (n >= 6) await d.queue.send("memory.extract", { chatId }, { key: `${chatId}:force` });
      else await d.queue.send("memory.extract", { chatId }, { delaySeconds: 180, key: chatId });
    }
    await d.queue.send("chat.summarize", { chatId }, { delaySeconds: 1800, key: chatId });
  } catch (err) {
    d.log(
      `brain: could not queue background work for ${userId.slice(0, 8)}: ${String(err).slice(0, 120)}`,
    );
  }
}
