import { describe, expect, it } from "vitest";
import { discover } from "./discover";
import { waitForJob } from "./pay";
import { getQuote } from "./quote";

const card = {
  name: "Scout",
  url: "https://x.example/a/scout",
  skills: [{ id: "research", name: "A short research brief" }],
  uaid: "uaid:aid:abc;uid=0",
  capabilities: {
    extensions: [
      {
        uri: "https://www.x402.org",
        params: {
          payee: "0.0.11743292",
          feeUnits: "20000",
          quoteUrl: "https://x.example/a/scout/quote",
          bookUrl: "https://x.example/a/scout/book",
        },
      },
    ],
  },
};
const json = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("hiring Scout from outside", () => {
  it("discovers it from its agent card", async () => {
    const found = await discover("https://x.example/a/scout/", json(card));
    expect(found).toMatchObject({
      cardUrl: "https://x.example/a/scout/.well-known/agent-card.json",
      payee: "0.0.11743292",
      bookUrl: "https://x.example/a/scout/book",
    });
  });

  it("refuses a page that is not an agent card with x402 terms", async () => {
    await expect(discover("https://x.example", json({ name: "x", skills: [] }))).rejects.toThrow(
      /not a Shikigami agent card/,
    );
  });

  it("takes the first offer, and refuses a fee above your limit", async () => {
    const offers = { offers: [{ key: "0xk", feeUnits: "20000", expiresAt: 1 }] };
    const ok = await getQuote("https://x.example/quote", { topic: "ETH" }, 50_000n, json(offers));
    expect(ok.key).toBe("0xk");
    await expect(
      getQuote("https://x.example/quote", { topic: "ETH" }, 10_000n, json(offers)),
    ).rejects.toThrow(/above your limit/);
    await expect(
      getQuote("https://x.example/quote", {}, 1n, json({ offers: [], reason: "no data" })),
    ).rejects.toThrow(/no data/);
  });

  it("polls the job until it is delivered", async () => {
    const answers = [
      { status: "held" },
      { status: "booking" },
      { status: "delivered", result: "brief" },
    ];
    const seen: string[] = [];
    const job = await waitForJob("https://x.example/jobs/0x1", {
      everyMs: 1,
      fetchImpl: (async () =>
        new Response(JSON.stringify(answers.shift()))) as unknown as typeof fetch,
      onStatus: (s) => seen.push(s),
    });
    expect(job.result).toBe("brief");
    expect(seen).toEqual(["held", "booking", "delivered"]);
  });
});
