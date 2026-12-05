import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { a2aRoutes } from "./routes";
import { bookingAgent, mem, rpc, stubFacilitator, userMessage } from "./test-kit";

let fac: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  fac = await stubFacilitator();
});
afterAll(() => void fac.server.close());

describe("POST /a2a: JSON-RPC 2.0 and the A2A error codes", () => {
  it("answers parse errors, invalid requests, unknown methods and bad params with the right codes", async () => {
    const { app } = bookingAgent(fac.url);
    expect((await rpc(app, "", undefined, "{nope")).error?.code).toBe(-32700);
    for (const bad of [
      "[]",
      '{"jsonrpc":"1.0","id":1,"method":"tasks/get"}',
      '{"jsonrpc":"2.0","method":"tasks/get"}',
      '{"jsonrpc":"2.0","id":1,"method":5}',
      "null",
    ])
      expect((await rpc(app, "", undefined, bad)).error?.code).toBe(-32600);
    expect((await rpc(app, "tasks/frobnicate")).error?.code).toBe(-32601);
    expect((await rpc(app, "message/send", {})).error?.code).toBe(-32602);
    expect((await rpc(app, "message/send", userMessage([]))).error?.code).toBe(-32602);
    expect(
      (await rpc(app, "message/send", userMessage([{ kind: "file", file: {} }]))).error?.code,
    ).toBe(-32005);
    expect((await rpc(app, "tasks/get", { id: "nope" })).error?.code).toBe(-32001);
    expect(
      (
        await rpc(
          app,
          "message/send",
          userMessage([{ kind: "text", text: "x" }], { taskId: "nope" }),
        )
      ).error?.code,
    ).toBe(-32001);
    expect((await rpc(app, "message/stream", {})).error?.code).toBe(-32004);
    expect((await rpc(app, "tasks/pushNotificationConfig/set", {})).error?.code).toBe(-32003);
    const ok = await rpc(app, "tasks/get", { id: "nope" });
    expect(ok).toMatchObject({ jsonrpc: "2.0", error: { message: "Task not found" } });
  });

  it("echoes the request id, and the extension header when the client activates it", async () => {
    const { app } = bookingAgent(fac.url);
    const res = await app.request("/a2a", {
      method: "POST",
      headers: { "x-a2a-extensions": "https://github.com/google-a2a/a2a-x402/v0.1" },
      body: '{"jsonrpc":"2.0","id":"abc","method":"tasks/get","params":{"id":"x"}}',
    });
    expect(res.headers.get("X-A2A-Extensions")).toContain("a2a-x402");
    expect(((await res.json()) as { id: string }).id).toBe("abc");
  });
});

describe("message/send input", () => {
  it("maps text to the one required string field; a data part names fields itself", async () => {
    const { app } = bookingAgent(fac.url);
    for (const parts of [
      [{ kind: "text", text: "ETH against BTC today" }],
      [{ kind: "data", data: { topic: "ETH against BTC today" } }],
    ]) {
      const r = await rpc(app, "message/send", userMessage(parts));
      expect(r.result).toMatchObject({
        kind: "task",
        status: { state: "input-required" },
        metadata: { "x402.payment.status": "payment-required" },
      });
    }
  });

  it("asks for the form (input-required) when text can't be mapped or a field is missing", async () => {
    const { app } = bookingAgent(fac.url);
    const r = await rpc(app, "message/send", userMessage([{ kind: "data", data: { other: 1 } }]));
    expect(r.result?.status.state).toBe("input-required");
    expect(r.result?.status.message?.parts).toContainEqual(
      expect.objectContaining({
        kind: "data",
        data: expect.objectContaining({ required: ["topic"] }),
      }),
    );
    const two = new Hono();
    a2aRoutes(two, {
      tasks: mem(),
      form: {
        type: "object",
        properties: { a: { type: "string" }, b: { type: "string" } },
        required: ["a", "b"],
      },
      skill: "x",
      publicUrl: "https://x.example/a/x",
    });
    const t = await rpc(two, "message/send", userMessage([{ kind: "text", text: "hello" }]));
    expect(t.result?.status.state).toBe("input-required");
    expect(JSON.stringify(t.result?.status.message)).toContain("structured input");
  });

  it("completes the missing input on the same task, and rejects an agent with no offer", async () => {
    const { app } = bookingAgent(fac.url);
    const first = await rpc(app, "message/send", userMessage([{ kind: "data", data: {} }]));
    const id = first.result?.id;
    const again = await rpc(
      app,
      "message/send",
      userMessage([{ kind: "text", text: "UNI" }], { taskId: id }),
    );
    expect(again.result).toMatchObject({
      id,
      status: { state: "input-required" },
      metadata: { "x402.payment.status": "payment-required" },
    });
    const none = await rpc(app, "message/send", userMessage([{ kind: "text", text: "nothing" }]));
    expect(none.result?.status.state).toBe("rejected");
  });
});
