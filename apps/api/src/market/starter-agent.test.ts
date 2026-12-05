import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { createAgent } from "@app/agent-kit";
import { fakeRegistry, stubFacilitator } from "@app/agent-kit/testing";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { summariser } from "../../../../templates/agent-starter/src/agent";
import { checkAgent } from "./checks";

const REGISTRY = "0.0.11329685";
let fac: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  fac = await stubFacilitator();
});
afterAll(() => void fac.server.close());

/** The starter template, run through the market's own review (nothing is paid). */
describe("the starter agent in the market's review", () => {
  it("passes every check a buyer would make", async () => {
    const key = generatePrivateKey();
    const agent = createAgent(summariser, {
      env: {
        AGENT_PRIVATE_KEY: key,
        AGENT_ACCOUNT_ID: "0.0.1234",
        AGENT_URL: "https://digest.example.com",
        FACILITATOR_URL: fac.url,
        AGENT_DATA_DIR: mkdtempSync(`${tmpdir()}/starter-`),
      },
      deps: {
        registry: fakeRegistry({ payee: privateKeyToAccount(key).address, amount: 1n })
          .registry as never,
        market: { delivery: vi.fn(), listing: vi.fn() } as never,
      },
    });
    const { endpoint, feeUnits, form } = agent.listing;
    // The review fetches https://digest.example.com/...: answer it from the agent's own app.
    const fetchImpl = ((url: string | URL, init?: RequestInit) =>
      agent.app.request(new Request(url, init))) as typeof fetch;
    const checks = await checkAgent(
      { agent: agent.agent.address, endpoint, feeUnits, form, delivered: 0 },
      { registryId: REGISTRY, fetchImpl },
    );
    expect(checks.map((c) => `${c.id}:${c.ok ? "ok" : c.note}`)).toEqual([
      "secure:ok",
      "reachable:ok",
      "quotes:ok",
      "signed:ok",
      "terms:ok",
      "record:ok",
    ]);
  });
});
