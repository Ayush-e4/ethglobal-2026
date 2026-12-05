import type { ChatFile, ChatImage } from "@app/shared";
import { and, eq, gt, sql } from "drizzle-orm";
import { chatStore } from "../chats/store";
import { chats, messages } from "../db/schema";
import { isTrivial, profileItem, retrieve, turnContextItem } from "./context";
import type { BrainDeps, Turn } from "./deps";
import { replay } from "./history";
import { userText } from "./items";
import { runLoop } from "./loop/run";
import { marketNote } from "./market-note";
import { approvalResponse, settleApprovals } from "./mcp/items";
import { personTools } from "./mcp/tools";
import { getSettings } from "./settings";
import { answerStanding } from "./standing/answer";
import type { Concierge, ConciergeInput, Item } from "./types";
import { capState } from "./usage";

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
 * model loop itself (rounds, tools, Stop, retries, caps, suggestions) is loop/run.ts.
 */
export function lunaAssistant(d: BrainDeps): Concierge {
  const { db, luna, limits } = d;
  const store = chatStore(db);
  const onMarket = marketNote(d.market?.market);
  return async (input: ConciergeInput) => {
    // Start / Not now on a standing order card is answered by the server, with no model call.
    if (input.standingOrder && d.standing)
      return answerStanding(d.standing.deps, d.standing.store, input);
    const { context, text, emit, mcpApproval: approval } = input;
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
    // A queued turn's message is saved before the turn runs, and later ones may be waiting behind
    // it: the reply sees only what came before its own message (docs/chat-protocol.md).
    const at = input.messageId ? rows.findIndex((m) => m.id === input.messageId) : -1;
    const history = await replay(db, at >= 0 ? rows.slice(0, at) : rows, skip);
    const lastAnswer =
      [...rows].reverse().find((m) => m.role === "assistant" && m.id !== skip)?.text ?? "";
    const memoryOn = settings.memoryMode === "on";
    const trivial = !approval && isTrivial(text) && images.length === 0 && files.length === 0;
    const retrieved =
      settings.memoryMode !== "off" && !trivial && !approval
        ? await retrieve({ db, luna }, userId, text, lastAnswer).catch(() => ({
            memories: [],
            summaries: [],
          }))
        : { memories: [], summaries: [] };
    await d.memories.touch(retrieved.memories.map((m) => m.id));

    const top = (await d.memories.list(userId)).slice(0, 30);
    const profile =
      settings.memoryMode !== "off" ? profileItem(settings, top) : profileItem(settings, []);
    // An answer to an approval card is sent as the answer item alone, right after the reply that
    // asked (the shape the API expects); any other turn gets its context note and the message.
    const contextItem = approval
      ? null
      : await turnContextItem(
          { db, loops: d.loops },
          { userId, chatId: context.chatId, settings, retrieved, now, market: await onMarket() },
        );
    const current = approval
      ? approvalResponse(approval.requestId, approval.approve)
      : userItem(text, images, files);
    // Turn order: profile, history, this turn's context note, the user's message. A request
    // nobody answered gets a decline after it (mcp/items.ts).
    const sent: Item[] = settleApprovals([
      ...(profile ? [profile] : []),
      ...history,
      ...(contextItem ? [contextItem] : []),
      current,
    ]);
    const mcpTools = d.mcp ? await personTools(d.mcp, userId) : [];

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
    const out = await runLoop(d, {
      turn,
      sent,
      history,
      trivial,
      searchesLeft: caps.searchesLeft,
      codeLeft: caps.codeLeft,
      mcpTools,
      mcpLeft: caps.mcpLeft,
      signal: input.signal,
      agentName: onMarket.agentName,
      now,
    });
    d.log(
      `assistant reply: ${out.rounds} round${out.rounds === 1 ? "" : "s"}, ≈ $${out.cost.toFixed(4)}${out.ended ? ` (${out.ended})` : ""}`,
    );
    void afterTurn(d, context.chatId, userId, settings.memoryMode);
    return {
      text: out.text,
      cards: out.cards,
      items: {
        user: contextItem ? [contextItem, savedUserItem(text, images, files)] : [current],
        assistant: out.items,
      },
      memoryIds: retrieved.memories.map((m) => m.id),
      userMessageId: input.messageId,
      runIds: turn.runIds,
      ...(out.suggestions.length ? { suggestions: out.suggestions } : {}),
      ...(out.ended ? { ended: out.ended } : {}),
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
