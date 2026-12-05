import type { Form } from "@app/shared";
import type { Context, Hono } from "hono";
import type { AgentSealing } from "../sealing";
import type { JsonStore } from "../store";
import { type Ctx, start, submit } from "./flow";
import { inputFrom } from "./input";
import { refresh } from "./progress";
import { asMessage, isTerminal, newTask, setStatus, text } from "./protocol";
import { openSealedMessage } from "./sealed";
import { ERR, RpcError, type TaskRecord, X402, X402_EXTENSION } from "./types";

export interface A2AConfig {
  sealing?: AgentSealing;
  tasks: JsonStore<TaskRecord>;
  form: Form;
  skill: string;
  publicUrl: string;
  network?: string;
}

const NOT_SUPPORTED: Record<string, [number, string]> = {
  "message/stream": [
    ERR.unsupportedOperation,
    "streaming is not supported: use message/send and tasks/get",
  ],
  "tasks/resubscribe": [ERR.unsupportedOperation, "streaming is not supported: use tasks/get"],
  "tasks/pushNotificationConfig/set": [
    ERR.pushNotSupported,
    "push notifications are not supported",
  ],
  "tasks/pushNotificationConfig/get": [
    ERR.pushNotSupported,
    "push notifications are not supported",
  ],
  "tasks/pushNotificationConfig/list": [
    ERR.pushNotSupported,
    "push notifications are not supported",
  ],
  "tasks/pushNotificationConfig/delete": [
    ERR.pushNotSupported,
    "push notifications are not supported",
  ],
  "agent/getAuthenticatedExtendedCard": [ERR.extendedCardNotConfigured, "no extended card"],
};

const ok = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: unknown, code: number, message: string, data?: unknown) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});

/** Reads a JSON-RPC 2.0 request: -32700 for bad JSON, -32600 for anything not a single request. */
export function parseRpc(body: string) {
  let j: unknown;
  try {
    j = JSON.parse(body);
  } catch {
    throw new RpcError(ERR.parse, "Parse error: the body is not JSON");
  }
  const r = j as { jsonrpc?: unknown; method?: unknown; id?: unknown; params?: unknown };
  if (Array.isArray(j))
    throw new RpcError(ERR.invalidRequest, "Invalid Request: batches are not supported");
  const idOk = typeof r?.id === "string" || typeof r?.id === "number";
  if (!r || typeof r !== "object" || r.jsonrpc !== "2.0" || typeof r.method !== "string" || !idOk)
    throw new RpcError(
      ERR.invalidRequest,
      'Invalid Request: needs jsonrpc "2.0", a method and an id',
    );
  return { id: r.id as string | number, method: r.method, params: r.params };
}

/**
 * POST /a2a: the agent's A2A v0.3 JSON-RPC endpoint (message/send, tasks/get, tasks/cancel),
 * paid with the a2a-x402 extension. Mount it LAST: it calls the agent's own routes, in process.
 */
export function a2aRoutes(app: Hono, d: A2AConfig) {
  const origin = new URL(d.publicUrl).origin;
  const lookup = app.routes.some((r) => r.method === "GET" && r.path === "/answer");
  const ctx: Ctx = {
    app,
    origin,
    form: d.form,
    skill: d.skill,
    publicUrl: d.publicUrl.replace(/\/+$/, ""),
    network: d.network ?? "testnet",
    sealing: d.sealing,
  };
  const busy = new Set<string>(); // a payment being settled: not twice at once

  const get = (id: unknown) => {
    const rec = typeof id === "string" ? d.tasks.get(id) : undefined;
    if (!rec) throw new RpcError(ERR.taskNotFound, "Task not found");
    return rec;
  };
  const save = (rec: TaskRecord) => {
    d.tasks.set(rec.task.id, rec);
    return rec.task;
  };

  async function send(params: Record<string, unknown> | undefined) {
    const message = asMessage(params?.message);
    const meta = { ...(params?.metadata as object), ...message.metadata } as Record<
      string,
      unknown
    >;
    const status = meta[X402.status];
    if (message.taskId) {
      const rec = get(message.taskId);
      const state = rec.task.status.state;
      if (rec.awaitingPayment && status === "payment-submitted") {
        if (busy.has(rec.task.id))
          throw new RpcError(ERR.unsupportedOperation, "this payment is being settled");
        busy.add(rec.task.id);
        try {
          return save(await submit(ctx, rec, meta[X402.payload]));
        } finally {
          busy.delete(rec.task.id);
        }
      }
      if (rec.awaitingPayment && status === "payment-rejected")
        return save({
          ...rec,
          awaitingPayment: false,
          task: setStatus(rec.task, "canceled", [text("Payment declined; nothing was charged.")], {
            [X402.status]: "payment-rejected",
          }),
        });
      if (isTerminal(state) || state === "working") {
        if (status === "payment-submitted") return (await refresh(ctx, rec)).task; // a replay: no second payment
        throw new RpcError(ERR.invalidParams, `Task is ${state}: start a new task (omit taskId)`);
      }
      if (rec.awaitingPayment) return rec.task; // still waiting for payment: the terms stand
      return save(await begin(rec, message));
    }
    const task = newTask(message.contextId);
    return save(await begin({ task, kind: lookup ? "lookup" : "booking", input: {} }, message));
  }

  /** Reads the job's input from a message; ask for more, or get the payment terms. */
  async function begin(rec: TaskRecord, message: ReturnType<typeof asMessage>) {
    const task = { ...rec.task, history: [...(rec.task.history ?? []), message] };
    // A sealed message is opened here; the history keeps it sealed.
    const opened = openSealedMessage(d.sealing, message);
    if (opened && "error" in opened)
      return { ...rec, task: setStatus(task, "input-required", [text(`${opened.error}.`)]) };
    const input = inputFrom(d.form, opened?.message ?? message, rec.input);
    if (!input.ok) return { ...rec, task: setStatus(task, "input-required", input.parts) };
    return start(ctx, {
      ...rec,
      task,
      input: input.values,
      ...(input.guest ? { guest: input.guest } : {}),
      ...(opened?.replyTo ? { replyTo: opened.replyTo } : {}),
    });
  }

  async function dispatch(method: string, params: unknown) {
    const p = (params && typeof params === "object" ? params : undefined) as
      | Record<string, unknown>
      | undefined;
    if (method === "message/send") return send(p);
    if (method === "tasks/get") {
      const rec = await refresh(ctx, get(p?.id));
      save(rec);
      const n = Number(p?.historyLength);
      return Number.isInteger(n) && n >= 0
        ? { ...rec.task, history: (rec.task.history ?? []).slice(-n || undefined) }
        : rec.task;
    }
    if (method === "tasks/cancel") {
      const rec = get(p?.id);
      if (!rec.awaitingPayment && rec.task.status.state !== "input-required")
        throw new RpcError(
          ERR.taskNotCancelable,
          `Task is ${rec.task.status.state} and can't be canceled here: a paid booking is canceled by the buyer on the escrow`,
        );
      return save({
        ...rec,
        awaitingPayment: false,
        task: setStatus(rec.task, "canceled", [text("Canceled; nothing was charged.")]),
      });
    }
    const no = NOT_SUPPORTED[method];
    if (no) throw new RpcError(no[0], no[1]);
    throw new RpcError(ERR.methodNotFound, `Method not found: ${method}`);
  }

  app.post("/a2a", async (c: Context) => {
    // A client that activated the a2a-x402 extension is told it is on.
    if (c.req.header("x-a2a-extensions")?.includes(X402_EXTENSION))
      c.header("X-A2A-Extensions", X402_EXTENSION);
    let id: unknown = null;
    try {
      const req = parseRpc(await c.req.text());
      id = req.id;
      return c.json(ok(id, await dispatch(req.method, req.params)));
    } catch (e) {
      if (e instanceof RpcError) return c.json(fail(id, e.code, e.message, e.data));
      console.error(`a2a: ${(e as Error).message}`);
      return c.json(fail(id, ERR.internal, "Internal error"));
    }
  });
}
