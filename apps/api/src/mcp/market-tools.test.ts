import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { hires, quotes } from "../db/schema";
import { call, ORIGIN, rpc, SCOUT, setup, token } from "./test-kit";

describe("Shikigami over MCP: following jobs and vetting agents", () => {
  it("instructions are generic: any agent, jobs not bookings", async () => {
    const s = await setup();
    const t = await token(s);
    const init = await rpc(s.mcp, t, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      },
    });
    const { instructions } = ((await init.json()) as { result: { instructions: string } }).result;
    expect(instructions).toMatch(/Browse/);
    expect(instructions).toMatch(/Scout/);
    expect(instructions).not.toMatch(/flight|hotel|IFSC|booking|traveller/i);
  });

  it("job_status: progress, a waiting approval, and HashScan proofs; only the owner's jobs", async () => {
    const steps = {
      events: [
        { seq: 1, type: "step", label: "Opened https://books.toscrape.com/" },
        { seq: 2, type: "approval_request", what: "Submit the form?" },
      ],
      done: false,
      waiting: [{ id: "a1", what: "Submit the form?" }],
    };
    const fetchImpl = vi.fn(async (_u: unknown, _i?: unknown) =>
      Response.json(steps),
    ) as unknown as typeof fetch;
    const s = await setup({ fetchImpl });
    const t = await token(s);
    await call(s.mcp, t, "hire", { quote: `0x${"ab".repeat(32)}` });
    const [h] = await s.db.select().from(hires);
    await s.db.insert(quotes).values({
      key: h?.quoteKey ?? "",
      chatId: h?.chatId ?? "",
      agentName: "Browse",
      agentAddress: SCOUT,
      endpoint: "https://browse.example",
      feeUnits: 100_000n,
      summary: "Check a page",
      expiresAt: new Date(Date.now() + 600_000),
    });
    await s.db
      .update(hires)
      .set({
        jobUrl: "https://browse.example/jobs/0x1",
        jobToken: "ab".repeat(32),
        payTx: "0.0.5@1800000000.000000001",
      })
      .where(eq(hires.id, h?.id ?? ""));
    const out = JSON.parse(
      (await call(s.mcp, t, "job_status", { job: h?.id })).content[0]?.text ?? "{}",
    );
    // The agent's private steps are read with the job's token.
    const sent = (fetchImpl as unknown as { mock: { calls: [string, { headers: unknown }][] } })
      .mock.calls[0];
    expect(sent?.[0]).toBe("https://browse.example/jobs/0x1/steps");
    expect(
      new Headers(sent?.[1].headers as ConstructorParameters<typeof Headers>[0]).get(
        "authorization",
      ),
    ).toBe(`Bearer ${"ab".repeat(32)}`);
    expect(out).toMatchObject({ agent: "Browse", status: "held" });
    expect(out.progress).toEqual([
      "step: Opened https://books.toscrape.com/",
      "approval_request: Submit the form?",
    ]);
    expect(out.waitingForApproval.where).toContain(`${ORIGIN}/chat/`);
    expect(out.timeline.map((e: { step: string }) => e.step)).toContain("hire");
    expect(out.proofs.some((p: { url: string }) => p.url.includes("hashscan.io"))).toBe(true);
    const gone = await call(s.mcp, t, "job_status", { job: crypto.randomUUID() });
    expect(gone.isError).toBe(true);
  });

  it("agent_books: revenue, cost, margin and the topic's HashScan link", async () => {
    const reader = {
      topicId: "0.0.99",
      read: async () => ({
        messages: 2,
        rejected: 0,
        lines: [
          {
            seq: 1,
            timestamp: "1800000000.000000001",
            record: {
              id: "rev-1",
              kind: "revenue",
              category: "hire",
              job: `0x${"11".repeat(32)}`,
              at: 1_800_000_000,
              description: "Paid for a job",
              amountUnits: "100000",
              counterparty: { account: "0.0.777" },
            },
          },
          {
            seq: 2,
            timestamp: "1800000001.000000001",
            record: {
              id: "inf-1",
              kind: "cost",
              category: "inference",
              job: `0x${"11".repeat(32)}`,
              at: 1_800_000_001,
              description: "Model calls",
              amountUnits: "20000",
            },
          },
        ],
      }),
    };
    const books = {
      reader,
      hashscanUrl: "https://hashscan.io/testnet",
      builderAccounts: new Set<string>(),
    };
    const s = await setup({ books: books as never });
    const t = await token(s);
    const out = JSON.parse(
      (await call(s.mcp, t, "agent_books", { agent: "scout.shikigami.eth" })).content[0]?.text ??
        "{}",
    );
    expect(out).toMatchObject({
      revenueUsdc: "0.10",
      costUsdc: "0.02",
      marginUsdc: "0.08",
      marginPercent: 80,
      outsideRevenueUsdc: "0.10",
      linesAddUp: true,
    });
    expect(out.topic.hashscan).toBe("https://hashscan.io/testnet/topic/0.0.99");
    const none = await setup();
    expect(
      (await call(none.mcp, await token(none), "agent_books", { agent: SCOUT })).content[0]?.text,
    ).toMatch(/No agent keeps/);
  });

  it("market_activity: counters and recent public records", async () => {
    const s = await setup();
    const out = JSON.parse(
      (await call(s.mcp, await token(s), "market_activity")).content[0]?.text ?? "{}",
    );
    expect(out).toMatchObject({ agents: 0, jobs: 0 });
    expect(Array.isArray(out.recent)).toBe(true);
  });
});
