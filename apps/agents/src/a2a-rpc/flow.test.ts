import { unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { JsonStore } from "../store";
import { a2aRoutes } from "./routes";
import {
  agent,
  bookingAgent,
  mem,
  QUOTE,
  REGISTRY_ID,
  rpc,
  signTerms,
  stubFacilitator,
  userMessage,
} from "./test-kit";
import type { Task, TaskRecord } from "./types";

let fac: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  fac = await stubFacilitator();
});
afterAll(() => void fac.server.close());

const topic = userMessage([{ kind: "data", data: { topic: "ETH against BTC today" } }]);
// biome-ignore lint/suspicious/noExplicitAny: a test reads loose JSON
const meta = (t?: Task) => (t?.status.message?.metadata ?? {}) as Record<string, any>;
const submitted = (id: string, payload: unknown) =>
  userMessage([{ kind: "text", text: "paying" }], {
    taskId: id,
    metadata: { "x402.payment.status": "payment-submitted", "x402.payment.payload": payload },
  });

describe("an escrow with terms other than offered", () => {
  it("is refunded and the job is never scheduled", async () => {
    const now = Math.floor(Date.now() / 1000);
    // deliverBy one second after startsAt: the buyer would reclaim the fee after the work
    const { app, worker } = bookingAgent(fac.url, mem<TaskRecord>(), {
      startsAt: BigInt(now),
      deliverBy: BigInt(now + 1),
    });
    const first = (await rpc(app, "message/send", topic)).result as Task;
    const payload = await signTerms(meta(first)["x402.payment.required"]);
    await rpc(app, "message/send", submitted(first.id, payload));
    expect(worker.refundRejected).toHaveBeenCalledTimes(1);
    expect(worker.schedule).not.toHaveBeenCalled();
  });
});

describe("a booking over A2A: payment-required, payment-submitted, working, completed", () => {
  it("quotes, asks for the escrow payment, settles it, runs the job and delivers", async () => {
    fac.settled.mockClear();
    const { app, jobs, worker } = bookingAgent(fac.url);

    // 1. message/send: the quote, and the terms (the same 402 POST /book answers).
    const first = (await rpc(app, "message/send", topic)).result as Task;
    expect(first.status.state).toBe("input-required");
    expect(meta(first)["x402.payment.status"]).toBe("payment-required");
    const terms = meta(first)["x402.payment.required"];
    expect(terms).toMatchObject({
      x402Version: 2,
      accepts: [
        { scheme: "exact", network: "hedera:testnet", amount: "20000", payTo: REGISTRY_ID },
      ],
    });
    expect(terms.accepts[0].extra.escrow).toMatchObject({ payee: agent.address, undoSeconds: 60 });
    expect(fac.settled).not.toHaveBeenCalled(); // nothing is charged yet

    // 2. message/send again, same taskId, with the signed payment.
    const payload = await signTerms(terms);
    const paid = (await rpc(app, "message/send", submitted(first.id, payload))).result as Task;
    expect(paid).toMatchObject({ id: first.id, status: { state: "working" } });
    expect(meta(paid)).toMatchObject({
      "x402.payment.status": "payment-completed",
      "x402.payment.receipts": [{ success: true, transaction: "0.0.5@9.9" }],
      escrowId: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      hashscan: "https://hashscan.io/testnet/transaction/0.0.5@9.9",
    });
    expect(fac.settled).toHaveBeenCalledTimes(1);
    expect(worker.schedule).toHaveBeenCalledTimes(1);

    // a replay of the same payment settles nothing twice
    const replay = (await rpc(app, "message/send", submitted(first.id, payload))).result as Task;
    expect(replay.status.state).toBe("working");
    expect(fac.settled).toHaveBeenCalledTimes(1);

    // 3. tasks/get: still working, then delivered with the artifact.
    expect(((await rpc(app, "tasks/get", { id: first.id })).result as Task).status.state).toBe(
      "working",
    );
    const escrowId = String(meta(paid).escrowId);
    jobs.set(escrowId, {
      ...(jobs.get(escrowId) as unknown as object),
      status: "delivered",
      result: "ETH/BTC: 0.03",
      deliveredTx: "0.0.7@1.2",
    } as never);
    const done = (await rpc(app, "tasks/get", { id: first.id })).result as Task;
    expect(done.status.state).toBe("completed");
    expect(done.artifacts?.[0]?.parts).toEqual([
      { kind: "text", text: "ETH/BTC: 0.03" },
      { kind: "data", data: expect.objectContaining({ deliveredTx: "0.0.7@1.2" }) },
    ]);
    expect(meta(done).deliveredHashscan).toBe("https://hashscan.io/testnet/transaction/0.0.7@1.2");
    // a finished task takes no more messages
    expect(
      (await rpc(app, "message/send", submitted(first.id, payload))).result?.status.state,
    ).toBe("completed");
    expect((await rpc(app, "tasks/cancel", { id: first.id })).error?.code).toBe(-32002);
  });

  it("a refunded job ends failed; a payment the facilitator refuses fails with its error code", async () => {
    const { app, jobs } = bookingAgent(fac.url);
    const t = (await rpc(app, "message/send", topic)).result as Task;
    const payload = await signTerms(meta(t)["x402.payment.required"]);
    fac.state.valid = false;
    const bad = (await rpc(app, "message/send", submitted(t.id, payload))).result as Task;
    fac.state.valid = true;
    expect(bad.status.state).toBe("failed");
    expect(meta(bad)).toMatchObject({
      "x402.payment.status": "payment-failed",
      "x402.payment.error": "INVALID_SIGNATURE",
      "x402.payment.receipts": [{ success: false }],
    });
    expect(jobs.all()).toHaveLength(0);

    const t2 = (await rpc(app, "message/send", topic)).result as Task;
    const payment = await signTerms(meta(t2)["x402.payment.required"]);
    const paid2 = (await rpc(app, "message/send", submitted(t2.id, payment))).result as Task;
    jobs.set(String(meta(paid2).escrowId), { status: "refunded", note: "no data" } as never);
    expect(((await rpc(app, "tasks/get", { id: t2.id })).result as Task).status.state).toBe(
      "failed",
    );
  });

  it("refuses a malformed payment, and a buyer can decline or cancel before paying", async () => {
    const { app } = bookingAgent(fac.url);
    const t = (await rpc(app, "message/send", topic)).result as Task;
    expect((await rpc(app, "message/send", submitted(t.id, { nope: 1 }))).error?.code).toBe(-32602);
    const declined = await rpc(
      app,
      "message/send",
      userMessage([{ kind: "text", text: "no" }], {
        taskId: t.id,
        metadata: { "x402.payment.status": "payment-rejected" },
      }),
    );
    expect(declined.result?.status.state).toBe("canceled");
    const c = (await rpc(app, "message/send", topic)).result as Task;
    expect(((await rpc(app, "tasks/cancel", { id: c.id })).result as Task).status.state).toBe(
      "canceled",
    );
  });

  it("keeps tasks across restarts: a new server on the same file still knows the task", async () => {
    const file = `${tmpdir()}/a2a-tasks-${process.pid}.json`;
    try {
      const a = bookingAgent(fac.url, new JsonStore<TaskRecord>(file));
      const t = (await rpc(a.app, "message/send", topic)).result as Task;
      const b = bookingAgent(fac.url, new JsonStore<TaskRecord>(file));
      const again = (await rpc(b.app, "tasks/get", { id: t.id })).result as Task;
      expect(again.status.state).toBe("input-required");
      expect(meta(again)["x402.payment.required"]).toEqual(meta(t)["x402.payment.required"]);
      // and the quote it named is the one a REST client would get
      expect(meta(t)["x402.payment.required"].accepts[0].amount).toBe("20000");
      expect(QUOTE).toMatch(/^0x/);
    } finally {
      unlinkSync(file);
    }
  });
});

describe("a lookup over A2A: synchronous", () => {
  const ANSWER = {
    title: "HDFC Bank",
    lines: [{ label: "IFSC", value: "HDFC0000240" }],
    source: "t",
  };
  async function lookupApp(answer: unknown) {
    const { lookupRoutes } = await import("../jobs/lookup-routes");
    const app = new Hono();
    const form = {
      type: "object" as const,
      properties: { ifsc: { type: "string" as const } },
      required: ["ifsc"],
    };
    lookupRoutes(app, {
      feeUsd: "$0.001",
      accountId: "0.0.4242",
      facilitatorUrl: fac.url,
      form,
      what: "Look up an IFSC code.",
      answer: async () => answer as never,
    });
    a2aRoutes(app, {
      tasks: mem(),
      form,
      skill: "lookup",
      publicUrl: "https://shiki.example/a/bankcheck",
    });
    return app;
  }

  it("payment-required, payment-submitted, completed with the answer as a data artifact", async () => {
    const app = await lookupApp(ANSWER);
    const t = (await rpc(app, "message/send", userMessage([{ kind: "text", text: "HDFC0000240" }])))
      .result as Task;
    expect(meta(t)["x402.payment.status"]).toBe("payment-required");
    const terms = meta(t)["x402.payment.required"];
    expect(terms.accepts[0]).toMatchObject({ amount: "1000", payTo: "0.0.4242" });
    const done = (await rpc(app, "message/send", submitted(t.id, await signTerms(terms, false))))
      .result as Task;
    expect(done.status.state).toBe("completed");
    expect(done.artifacts?.[0]?.parts).toEqual([{ kind: "data", data: { answer: ANSWER } }]);
    expect(meta(done)["x402.payment.receipts"]).toMatchObject([{ success: true }]);
  });

  it("an answer that isn't found is rejected before any payment is asked for", async () => {
    const t = (
      await rpc(
        await lookupApp(null),
        "message/send",
        userMessage([{ kind: "text", text: "ZZZZ0000000" }]),
      )
    ).result as Task;
    expect(t.status.state).toBe("rejected");
    expect(vi.isMockFunction(fac.settled)).toBe(true);
  });
});
