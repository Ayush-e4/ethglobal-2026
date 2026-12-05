import { aadFor, encodePublicKey, generateKeypair, openJson, sealJson } from "@app/seal";
import { generatePrivateKey } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentSealing } from "../sealing";
import { agent, bookingAgent, rpc, stubFacilitator, userMessage } from "./test-kit";
import type { Part } from "./types";

const sealing = agentSealing(generatePrivateKey(), agent.address);
let fac: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  fac = await stubFacilitator();
});
afterAll(() => void fac.server.close());

const sealedMessage = (input: object, reply = generateKeypair()) => ({
  reply,
  message: userMessage([
    {
      kind: "data",
      data: {
        sealed: sealJson(
          sealing.publicKey,
          { input, replyTo: encodePublicKey(reply.publicKey) },
          aadFor("a2a", agent.address),
        ),
      },
    },
  ]),
});

describe("A2A with sealed input", () => {
  it("opens a sealed message, quotes it, and seals the offer to the buyer's key", async () => {
    const { app, tasks } = bookingAgent(fac.url, undefined, {}, sealing);
    const { message, reply } = sealedMessage({ topic: "the secret merger" });
    const r = await rpc(app, "message/send", message);
    expect(r.result?.status.state).toBe("input-required");
    const parts = r.result?.status.message?.parts as Part[];
    // what the agent says back names nothing of the request, and carries the offer sealed
    expect(JSON.stringify(r.result)).not.toContain("A short brief");
    expect(JSON.stringify(r.result)).not.toContain("secret merger");
    const sealed = parts.find((p) => p.kind === "data" && "sealed" in p.data);
    const env = (sealed as unknown as { data: { sealed: never } }).data.sealed;
    const opened = openJson<{ offer: { summary: string } }>(
      reply.secretKey,
      env,
      aadFor("a2a-result", agent.address, r.result?.id as string),
    );
    expect(opened.offer.summary).toBe("A short brief");
    // the agent kept who to reply to, and the stored history still holds the envelope
    expect(tasks.get(r.result?.id as string)?.replyTo).toBe(encodePublicKey(reply.publicKey));
    expect(JSON.stringify(tasks.get(r.result?.id as string)?.task.history)).not.toContain(
      "secret merger",
    );
  });

  it("refuses an envelope sealed for another context or another agent", async () => {
    const { app } = bookingAgent(fac.url, undefined, {}, sealing);
    const other = agentSealing(generatePrivateKey(), agent.address);
    const bad = userMessage([
      {
        kind: "data",
        data: {
          sealed: sealJson(
            other.publicKey,
            { input: { topic: "x" } },
            aadFor("a2a", agent.address),
          ),
        },
      },
    ]);
    const r = await rpc(app, "message/send", bad);
    expect(r.result?.status.state).toBe("input-required");
    expect(JSON.stringify(r.result?.status.message)).toMatch(/could not be opened/);
  });

  it("an agent without a key says so, and never guesses", async () => {
    const { app } = bookingAgent(fac.url);
    const { message } = sealedMessage({ topic: "x" });
    const r = await rpc(app, "message/send", message);
    expect(JSON.stringify(r.result?.status.message)).toMatch(/takes no sealed input/);
  });
});
