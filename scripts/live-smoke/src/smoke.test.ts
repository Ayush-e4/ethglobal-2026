import { describe, expect, it } from "vitest";
import { a2aProblem } from "./a2a";
import { parseArgs } from "./args";
import { findAnswer, firstOption, hireOutcome, needsPerson, pickQuote, usdc } from "./cards";
import { auditAgents, booksProblem, cardProblem } from "./health";
import { exitCode, json, summarize, table } from "./report";
import { newReleased } from "./scout";
import { foldEvents, parseBlock, parseSse, splitBlocks } from "./sse";
import { validRecipient } from "./swap";

const sse = (...events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

describe("sse", () => {
  it("parses data blocks and skips pings and junk", () => {
    const text =
      sse({ type: "text", delta: "Hi" }) +
      "event: ping\ndata: {}\n\n" +
      "data: not json\n\n" +
      sse({ type: "done", messageId: "m1" });
    expect(parseSse(text).map((e) => e.type)).toEqual(["text", "done"]);
  });

  it("holds back a block that is still arriving", () => {
    const { blocks, rest } = splitBlocks('data: {"type":"text","delta":"a"}\n\ndata: {"type":"te');
    expect(blocks).toHaveLength(1);
    expect(rest).toBe('data: {"type":"te');
  });

  it("handles CRLF and multi-line data", () => {
    expect(parseBlock('data: {"type":"text",\ndata: "delta":"x"}')?.type).toBe("text");
    expect(parseSse('data: {"type":"done","messageId":"1"}\r\n\r\n')).toHaveLength(1);
  });

  it("folds a reply into text, cards and its ending", () => {
    const turn = foldEvents(
      parseSse(
        sse(
          { type: "status", label: "Looking" },
          { type: "text", delta: "LINK is " },
          { type: "text", delta: "$20" },
          { type: "card", card: { type: "answer", payTx: "0.0.1@2.3" } },
          { type: "done", messageId: "m" },
        ),
      ),
    );
    expect(turn).toMatchObject({ text: "LINK is $20", done: true, error: null });
    expect(turn.cards).toHaveLength(1);
    expect(foldEvents(parseSse(sse({ type: "error", message: "boom" }))).error).toBe("boom");
  });
});

describe("cards", () => {
  const quotes = {
    type: "quotes",
    quotes: [
      { key: "0x1", title: "A brief", feeUnits: "20000", reply: "Hire Scout: A brief (quote 0x1)" },
      { key: "0x2", title: "Other", feeUnits: "1", reply: "Hire Browse: Other (quote 0x2)" },
    ],
  };

  it("finds a paid answer, not an unpaid one", () => {
    expect(findAnswer([{ type: "answer", payTx: "0.0.1@2.3" }])).not.toBeNull();
    expect(findAnswer([{ type: "answer", payTx: "" }, { type: "agents" }])).toBeNull();
  });

  it("picks the offer for the named agent", () => {
    expect(pickQuote([quotes], "Scout")?.reply).toBe("Hire Scout: A brief (quote 0x1)");
    expect(pickQuote([quotes], "Browse")?.key).toBe("0x2");
    expect(pickQuote([quotes], "Swap")).toBeNull();
  });

  it("reads options and cards that need a person", () => {
    const options = {
      type: "options",
      options: [
        { label: "a", reply: "go a" },
        { label: "b", reply: "go b" },
      ],
    };
    expect(firstOption([options])).toBe("go a");
    expect(firstOption([quotes])).toBeNull();
    expect(needsPerson([{ type: "limit" }])).toBe("limit");
    expect(needsPerson([quotes])).toBeNull();
  });

  it("formats USDC units and classifies a hire", () => {
    expect(usdc("20000")).toBe("0.02");
    expect(usdc("2000000")).toBe("2");
    expect(hireOutcome("held")).toBe("open");
    expect(hireOutcome("released")).toBe("done");
    expect(hireOutcome("refunded")).toBe("bad");
  });
});

describe("health audits", () => {
  const a = (name: string, status = "approved") => ({ address: "0x1", name, review: { status } });
  it("names missing and unapproved agents", () => {
    const r = auditAgents(
      [a("Scout"), a("Browse", "suspended")],
      ["Scout", "Browse", "Bank Check"],
    );
    expect(r.missing).toEqual(["Bank Check"]);
    expect(r.unapproved).toEqual(["Browse (suspended)"]);
  });
  it("checks an agent card", () => {
    expect(cardProblem({ name: "Scout", url: "https://x/a2a" }, "Scout")).toBeNull();
    expect(cardProblem({ name: "Other", url: "u" }, "Scout")).toMatch(/not "Scout"/);
    expect(cardProblem(null, "Scout")).toBeTruthy();
  });
  it("checks the books reconcile", () => {
    expect(
      booksProblem({ reconciliation: { ok: true, rejectedMessages: 0, lines: 3 } }),
    ).toBeNull();
    expect(booksProblem({ reconciliation: { ok: false, lines: 3 } })).toMatch(/reconcile/);
    expect(booksProblem({})).toBeTruthy();
  });
});

describe("scout books and a2a", () => {
  const sub = (escrow: string, steps: string[], tone = "done") => ({ escrow, steps, tone });
  it("takes only new sub-hires that were released", () => {
    const now = [
      sub("0xold", ["held", "delivered", "released"]),
      sub("0xnew", ["held", "delivered", "released"]),
      sub("0xbad", ["held", "delivered", "disputed", "refunded"], "bad"),
      sub("0xopen", ["held"], "now"),
    ];
    expect(newReleased(new Set(["0xold"]), now).map((h) => h.escrow)).toEqual(["0xnew"]);
  });

  it("wants input-required with escrow payment terms", () => {
    const good = {
      result: {
        status: {
          state: "input-required",
          message: {
            metadata: {
              "x402.payment.status": "payment-required",
              "x402.payment.required": {
                accepts: [{ amount: "20000", payTo: "0.0.1", extra: { escrow: {} } }],
              },
            },
          },
        },
      },
    };
    expect(a2aProblem(good)).toBeNull();
    expect(a2aProblem({ result: { status: { state: "working" } } })).toMatch(/working/);
    expect(a2aProblem({ error: { message: "nope" } })).toMatch(/nope/);
  });
});

describe("options and report", () => {
  it("reads flags and env", () => {
    const o = parseArgs(["--", "--scout", "--json", "--bogus"], {
      BASE_URL: "http://x/",
      SMOKE_SWAP_RECIPIENT: " 0xabc ",
    });
    expect(o).toMatchObject({ base: "http://x", scout: true, json: true, recipient: "0xabc" });
    expect(o.unknown).toEqual(["--bogus"]);
    expect(parseArgs([], {}).base).toContain("heyshikigami");
  });

  it("validates the swap recipient", () => {
    expect(validRecipient(`0x${"a".repeat(40)}`)).toBe(true);
    expect(validRecipient("0x123")).toBe(false);
    expect(validRecipient(undefined)).toBe(false);
  });

  const results = [
    { name: "api health", ok: true, ms: 120, link: "https://x/api/health" },
    { name: "scout", ok: false, ms: 4000, note: "no offer" },
    { name: "swap", ok: true, ms: 0, skipped: true, note: "not asked" },
  ];

  it("prints a table, with failures spelled out", () => {
    const t = table(results);
    expect(t).toContain("api health  ok");
    expect(t).toContain("FAIL");
    expect(t).toContain("FAIL scout: no offer");
    expect(t).toContain("skip");
  });

  it("counts, exits non-zero on a failure, and emits JSON", () => {
    expect(summarize(results)).toEqual({ ok: false, passed: 1, failed: 1, skipped: 1 });
    expect(exitCode(results)).toBe(1);
    expect(exitCode([results[0] as never])).toBe(0);
    expect(JSON.parse(json("http://x", results))).toMatchObject({ baseUrl: "http://x", failed: 1 });
  });
});
