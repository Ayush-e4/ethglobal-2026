import { randomUUID } from "node:crypto";

/** The a2a-x402 extension (github.com/google-agentic-commerce/a2a-x402, v0.1). */
export const X402_EXTENSION = "https://github.com/google-a2a/a2a-x402/v0.1";
export const KEY = {
  status: "x402.payment.status",
  required: "x402.payment.required",
  payload: "x402.payment.payload",
  receipts: "x402.payment.receipts",
} as const;

export interface Part {
  kind: string;
  text?: string;
  data?: Record<string, unknown>;
}
export interface Task {
  id: string;
  contextId: string;
  status: { state: string; message?: { parts: Part[]; metadata?: Record<string, unknown> } };
  artifacts?: { artifactId: string; parts: Part[] }[];
  metadata?: Record<string, unknown>;
}
/** What an x402 server asks for (x402 v2 PaymentRequired), carried in the task's metadata. */
export interface PaymentTerms {
  x402Version: number;
  accepts: { amount: string; payTo: string; asset: string; extra?: { escrow?: unknown } }[];
}

/** One A2A JSON-RPC 2.0 call. A JSON-RPC error becomes a thrown Error with its code. */
export async function rpc<T = Task>(
  url: string,
  method: string,
  params: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-a2a-extensions": X402_EXTENSION },
    body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method, params }),
    signal: AbortSignal.timeout(120_000),
  });
  const j = (await res.json().catch(() => null)) as {
    result?: T;
    error?: { code: number; message: string };
  } | null;
  if (j?.error) throw new Error(`A2A ${method}: ${j.error.message} (${j.error.code})`);
  if (!j?.result) throw new Error(`A2A ${method}: HTTP ${res.status} and no result`);
  return j.result;
}

export const userMessage = (
  parts: unknown[],
  extra: { taskId?: string; metadata?: Record<string, unknown> } = {},
) => ({
  message: { kind: "message", role: "user", messageId: randomUUID(), parts, ...extra },
});

/** The payment terms a task asks for, or null when it isn't waiting for payment. */
export function termsOf(task: Task): PaymentTerms | null {
  const m = task.status.message?.metadata ?? task.metadata ?? {};
  return m[KEY.status] === "payment-required" ? (m[KEY.required] as PaymentTerms) : null;
}

export const wordsOf = (parts: Part[] = []) =>
  parts
    .filter((p) => p.kind === "text")
    .map((p) => p.text)
    .join(" ");

/** Polls tasks/get until the task ends (completed, failed, canceled, rejected). */
export async function waitForTask(
  url: string,
  id: string,
  o: {
    everyMs?: number;
    timeoutMs?: number;
    onState?: (s: string) => void;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<Task> {
  const end = Date.now() + (o.timeoutMs ?? 15 * 60_000);
  let last = "";
  while (Date.now() < end) {
    const t = await rpc(url, "tasks/get", { id }, o.fetchImpl);
    if (t.status.state !== last) {
      last = t.status.state;
      o.onState?.(last);
    }
    if (["completed", "failed", "canceled", "rejected"].includes(t.status.state)) return t;
    await new Promise((r) => setTimeout(r, o.everyMs ?? 10_000));
  }
  throw new Error(`task ${id} is still not done`);
}
