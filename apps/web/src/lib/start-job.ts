import { api, type ChatSummary } from "./api";
import { ApiError } from "./errors";

/**
 * The public site's way into the product with a job already said: "What do you need done?" on
 * the home page, a starter chip, or the demo button. Signed in, it opens a new chat that sends
 * the text at once; signed out, the text waits in this tab (never in the URL) while the visitor
 * signs in, and the login page carries on from there.
 */

const ASK_KEY = "home:ask";
/** The same key the chat home uses to hand a new chat its first message (ChatHome's PENDING_KEY). */
const pendingKey = (chatId: string) => `pending:${chatId}`;

export const cleanAsk = (text: string) => text.trim().replace(/\s+/g, " ").slice(0, 2000);

export function keepAsk(text: string) {
  try {
    if (text) sessionStorage.setItem(ASK_KEY, text);
    else sessionStorage.removeItem(ASK_KEY);
  } catch {
    // storage blocked: they'll just type it again
  }
}

export function peekAsk(): string | null {
  try {
    return sessionStorage.getItem(ASK_KEY);
  } catch {
    return null;
  }
}

export function takeAsk(): string | null {
  const ask = peekAsk();
  keepAsk("");
  return ask;
}

/** Opens a chat whose first message is `text`; returns its path. Throws the API's error. */
export async function openChatWith(text: string): Promise<string> {
  const chat = await api<ChatSummary>("/chats", {
    method: "POST",
    body: { title: text.slice(0, 60) },
  });
  try {
    sessionStorage.setItem(pendingKey(chat.id), JSON.stringify({ text, photos: [], files: [] }));
  } catch {
    // storage blocked: the chat opens empty and they type it there
  }
  return `/chat/${chat.id}`;
}

/** Signed in: the new chat's path. Signed out: the text is kept and the way is /login. */
export async function startJob(text: string): Promise<string> {
  const ask = cleanAsk(text);
  if (!ask) return "/chat";
  try {
    return await openChatWith(ask);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      keepAsk(ask);
      return "/login?next=/chat";
    }
    throw err;
  }
}

/** "Try the demo": a demo session, then the chat (with the kept job, if there is one). */
export async function startDemo(text?: string): Promise<string> {
  await api("/auth/demo", { method: "POST" });
  const ask = cleanAsk(text ?? takeAsk() ?? "");
  return ask ? openChatWith(ask) : "/chat";
}
