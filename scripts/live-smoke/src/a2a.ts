import { getJson } from "./http";
import { type Result, timed } from "./report";

interface PaymentRequired {
  accepts?: { payTo?: string; amount?: string; network?: string; extra?: { escrow?: unknown } }[];
}

/** Reads a `message/send` answer: it must wait for payment (input-required) and say what it costs. */
export function a2aProblem(reply: unknown): string | null {
  const r = reply as {
    error?: { message?: string };
    result?: {
      status?: { state?: string; message?: { metadata?: Record<string, unknown> } };
    };
  };
  if (r?.error) return `JSON-RPC error: ${r.error.message ?? JSON.stringify(r.error)}`;
  const status = r?.result?.status;
  if (status?.state !== "input-required")
    return `task state is "${status?.state}", not input-required`;
  const meta = status.message?.metadata ?? {};
  if (meta["x402.payment.status"] !== "payment-required") return "no x402 payment-required status";
  const req = meta["x402.payment.required"] as PaymentRequired | undefined;
  const option = req?.accepts?.[0];
  if (!option?.amount || !option.payTo) return "payment-required has no accepted option";
  if (!option.extra?.escrow) return "the payment option is not held in escrow";
  return null;
}

/** A2A path, read only: Scout's /a2a quotes a brief and asks for payment. Never pays. */
export async function a2aPath(base: string): Promise<Result> {
  return timed("a2a: scout asks for payment, nothing paid", async () => {
    const agents = await getJson<{ name: string; address: string }[]>(`${base}/api/market/agents`);
    const scout = agents.find((a) => a.name === "Scout");
    if (!scout) throw new Error("Scout is not in the market list");
    const url = `${base}/a/scout/a2a`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-a2a-extensions": "https://github.com/google-a2a/a2a-x402/v0.1",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "message/send",
        params: {
          message: {
            kind: "message",
            role: "user",
            messageId: `smoke-${Date.now()}`,
            parts: [{ kind: "data", data: { topic: "Uniswap and the UNI token" } }],
          },
        },
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`POST ${url} answered ${res.status}`);
    const problem = a2aProblem(await res.json());
    if (problem) throw new Error(problem);
    return { link: url, note: "input-required, payment-required, escrow terms present" };
  });
}
