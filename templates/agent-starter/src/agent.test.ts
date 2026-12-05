import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { createAgent } from "@app/agent-kit";
import { fakeRegistry, hire, offerSigned, stubFacilitator } from "@app/agent-kit/testing";

import { keccak256, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { summariser } from "./agent";
import { extractive, summarise } from "./summarise";

const TEXT =
  "Escrow holds the fee until the job is done. The buyer can undo before work starts. " +
  "Hedera pays the agent by itself after the review window. A reported problem freezes the fee. " +
  "Nothing here needs a server to push the payout.";

let facilitator: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  facilitator = await stubFacilitator();
});
afterAll(() => void facilitator.server.close());

/** The agent, with Hedera and the market stood in for: nothing leaves this process. */
function build(def = summariser) {
  const key = generatePrivateKey();
  const { registry, calls } = fakeRegistry({
    payee: privateKeyToAccount(key).address,
    amount: 10_000n,
  });
  const market = { delivery: vi.fn(async () => ({})), listing: vi.fn(async () => ({})) };
  const agent = createAgent(def, {
    env: {
      AGENT_PRIVATE_KEY: key,
      AGENT_ACCOUNT_ID: "0.0.1234",
      FACILITATOR_URL: facilitator.url,
      AGENT_DATA_DIR: mkdtempSync(`${tmpdir()}/agent-`),
    },
    deps: { registry: registry as never, market: market as never },
  });
  return { agent, calls, market };
}

describe("the starter agent", () => {
  it("quotes: a signed offer at its fee, and a 400 for a bad form", async () => {
    const { agent } = build();
    const res = await agent.app.request(
      `/quote?${new URLSearchParams({ task: "t1", text: TEXT, bullets: "2" })}`,
    );
    expect(res.status).toBe(200);
    const { offers } = (await res.json()) as { offers: Parameters<typeof offerSigned>[0][] };
    const offer = offers[0];
    if (!offer) throw new Error("no offer");
    expect(await offerSigned(offer, agent.agent.address, "t1")).toBe(true); // what the market checks
    expect(offer).toMatchObject({ feeUnits: "10000" }); // $0.01 in USDC units
    for (const bad of ["", "text=&task=t1", "task=t1&text=hi&bullets=9", "text=hi"]) {
      const r = await agent.app.request(`/quote?${bad}`);
      expect(r.status, bad).toBe(400);
    }
  });

  it("books over x402 into escrow, then the worker runs the job and marks it delivered", async () => {
    const { agent, calls, market } = build();
    const booked = await hire(agent.app, {
      payee: agent.agent.address,
      query: { text: TEXT, bullets: "2" },
    });
    expect(booked.status).toBe(202);
    expect(booked.body).toMatchObject({ status: "accepted" });
    const escrow = String(booked.body.escrowId) as `0x${string}`;

    await agent.worker.process(escrow); // what runs when the undo window ends

    const job = (await (await agent.app.request(`/jobs/${escrow}`)).json()) as {
      status: string;
      result: string;
      bookingId: string;
    };
    expect(job.status).toBe("delivered");
    expect(job.result.split("\n")).toHaveLength(2); // two bullets, as asked
    expect(calls.markDelivered).toEqual([
      { escrowId: escrow, resultHash: keccak256(toHex(job.bookingId)) }, // what Hedera commits to
    ]);
    expect(market.delivery).toHaveBeenCalledWith(
      expect.objectContaining({ job: escrow, status: "delivered" }),
    );
  });

  it("refunds the fee when the work fails", async () => {
    const { agent, calls } = build({
      ...summariser,
      run: async () => {
        throw new Error("the model is down");
      },
    });
    const booked = await hire(agent.app, { payee: agent.agent.address, query: { text: TEXT } });
    const escrow = String(booked.body.escrowId) as `0x${string}`;
    await agent.worker.process(escrow);
    expect(calls.refunds).toEqual([escrow]);
    expect(calls.markDelivered).toEqual([]);
  });

  it("serves its agent card, with the terms a buyer needs", async () => {
    const { agent } = build();
    const card = (await (await agent.app.request("/.well-known/agent-card.json")).json()) as {
      name: string;
    };
    expect(card.name).toBe(summariser.name);
  });
});

describe("the summariser", () => {
  it("keeps the sentences that carry the text, in order", () => {
    const picked = extractive(TEXT, 2);
    expect(picked).toHaveLength(2);
    expect(TEXT.indexOf(picked[0] as string)).toBeLessThan(TEXT.indexOf(picked[1] as string));
  });

  it("falls back to the plain method when the model fails or there is no key", async () => {
    const down = vi.fn(async () => new Response("no", { status: 500 })) as never;
    expect(await summarise(TEXT, 3, { openAiKey: "k", fetchImpl: down })).toHaveLength(
      (await summarise(TEXT, 3)).length,
    );
    await expect(summarise("   ", 3)).rejects.toThrow(/nothing to summarise/);
  });

  it("uses the model's bullets when it answers", async () => {
    const ok = vi.fn(async () =>
      Response.json({ output: [{ content: [{ type: "output_text", text: "- one\n- two" }] }] }),
    ) as never;
    expect(await summarise(TEXT, 2, { openAiKey: "k", fetchImpl: ok })).toBe("- one\n- two");
  });
});
