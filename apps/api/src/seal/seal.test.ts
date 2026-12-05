import { signOffer } from "@app/records";
import {
  aadFor,
  decodeEnvelope,
  deriveFromSecret,
  digestOf,
  fingerprint,
  openJson,
  sealJson,
} from "@app/seal";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { type MarketAgent, marketOf } from "../concierge/market";
import { ensService } from "../ens/service";
import { decideSealKey, listingSealKey } from "./keys";

const agentKey = privateKeyToAccount(generatePrivateKey());
const agentSeal = deriveFromSecret(new Uint8Array(32).fill(9)).keypair;
const SEAL_PUB = Buffer.from(agentSeal.publicKey).toString("base64url");
const FP = fingerprint(agentSeal.publicKey);

describe("which key a job is sealed to", () => {
  it("is verified only when the name is proven AND its record equals the key", () => {
    const a = { sealKey: SEAL_PUB };
    expect(decideSealKey(a, true, "match")).toEqual({ status: "verified", key: SEAL_PUB });
    expect(decideSealKey(a, false, "match")).toEqual({ status: "unverified", key: SEAL_PUB });
    expect(decideSealKey(a, true, "unset")).toEqual({ status: "unverified", key: SEAL_PUB });
    expect(decideSealKey(a, true, "unreachable")).toEqual({ status: "unverified", key: SEAL_PUB });
    expect(decideSealKey(a, true, "mismatch")).toEqual({ status: "mismatch" });
    expect(decideSealKey({}, true, "match")).toEqual({ status: "none" });
  });

  it("without ENS, the listing's key is used and called unverified", async () => {
    expect(await listingSealKey({ sealKey: SEAL_PUB } as MarketAgent)).toEqual({
      status: "unverified",
      key: SEAL_PUB,
    });
    expect(await listingSealKey({} as MarketAgent)).toEqual({ status: "none" });
  });

  const ens = (text: string | null, name: "verified" | "mismatch" = "verified") =>
    ensService({
      verifier: { verify: async () => ({ status: name }) as never },
      reads: {
        text: async (_n: string, k: string) => (k === "com.shikigami.seal-key" ? text : null),
        addr: async () => null,
        data: async () => null,
      },
      market: { all: async () => [] },
    });
  const agent = {
    name: "Scout",
    agent: agentKey.address,
    ens: "scout.shikigami.eth",
    sealKey: SEAL_PUB,
  } as MarketAgent;

  it("ENS: the record equals the key and the name is proven -> verified", async () => {
    expect(await ens(FP).sealing(agent)).toEqual({ status: "verified", key: SEAL_PUB });
  });
  it("ENS: a record naming another key refuses; no record still seals, unverified", async () => {
    expect((await ens(`sha256:${"00".repeat(32)}`).sealing(agent)).status).toBe("mismatch");
    expect(await ens(null).sealing(agent)).toEqual({ status: "unverified", key: SEAL_PUB });
    expect((await ens(FP, "mismatch").sealing(agent)).status).toBe("unverified");
  });
  it("ENS: an agent with no key is not sealed to, and no name is only unverified", async () => {
    expect(await ens(FP).sealing({ ...agent, sealKey: undefined })).toEqual({ status: "none" });
    expect(await ens(FP).sealing({ ...agent, ens: undefined })).toEqual({
      status: "unverified",
      key: SEAL_PUB,
    });
  });
});

describe("get_quotes: sealed to agents that publish a key", () => {
  const row = (name: string, sealKey?: string) => ({
    agent: {
      address: agentKey.address.toLowerCase(),
      name,
      skill: "research",
      title: "A brief",
      description: "",
      endpoint: `https://${name.toLowerCase()}.example`,
      hederaAccount: "0.0.1",
      erc8004Id: null,
      feeUnits: 20_000n,
      kind: "booking" as const,
      form: {
        type: "object" as const,
        properties: { topic: { type: "string" as const } },
        required: ["topic"],
      },
      service: null,
      guest: null,
      listingId: "x",
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    hcsSeq: null,
    hcsTx: null,
    payload: sealKey ? { sealKey } : {},
  });
  const none = async () => new Map();
  const reads = (...rows: ReturnType<typeof row>[]) => ({
    agents: async () => rows,
    delivered: none,
    ratings: none,
    disputes: none,
  });

  /** An agent's /quote: opens a sealed request, answers sealed to the key it carried. */
  function agentThatOpens() {
    const seen: URL[] = [];
    const fetchImpl = (async (url: URL) => {
      seen.push(url);
      const task = url.searchParams.get("task") ?? "";
      const raw = url.searchParams.get("sealed");
      const body = async (topic: unknown) => {
        const offer = {
          key: `0x${"aa".repeat(32)}`,
          title: "Brief",
          summary: `Research brief: ${topic}`,
          feeUnits: "20000",
          expiresAt: Math.floor(Date.now() / 1000) + 600,
        };
        return { offers: [{ ...offer, sig: await signOffer(agentKey, offer, task) }] };
      };
      if (!raw) return Response.json(await body(url.searchParams.get("topic")));
      const asked = openJson<{ input: { topic: string }; replyTo: string }>(
        agentSeal.secretKey,
        decodeEnvelope(raw),
        aadFor("quote", agentKey.address, task),
      );
      return Response.json({
        sealed: sealJson(
          asked.replyTo,
          await body(asked.input.topic),
          aadFor("quote-reply", agentKey.address, task, digestOf(raw)),
        ),
      });
    }) as unknown as typeof fetch;
    return { fetchImpl, seen };
  }

  it("never puts the form in the URL, and opens the signed offers from the sealed reply", async () => {
    const { fetchImpl, seen } = agentThatOpens();
    const m = marketOf(reads(row("Scout", SEAL_PUB)) as never, fetchImpl);
    const r = await m.quotes("research", { topic: "the private merger" });
    expect(seen[0]?.search).not.toContain("merger");
    expect(seen[0]?.searchParams.get("topic")).toBeNull();
    expect(r.offers).toHaveLength(1);
    expect(r.offers[0]).toMatchObject({
      sealed: "unverified",
      summary: "Research brief: the private merger",
    });
  });

  it("marks the offers verified when the key is confirmed by ENS", async () => {
    const { fetchImpl } = agentThatOpens();
    const m = marketOf(reads(row("Scout", SEAL_PUB)) as never, fetchImpl, undefined, async () => ({
      status: "verified",
      key: SEAL_PUB,
    }));
    expect((await m.quotes("research", { topic: "x" })).offers[0]?.sealed).toBe("verified");
  });

  it("asks an agent without a key the old way, and says nothing is sealed", async () => {
    const { fetchImpl, seen } = agentThatOpens();
    const r = await marketOf(reads(row("Plain")) as never, fetchImpl).quotes("research", {
      topic: "plain topic",
    });
    expect(seen[0]?.searchParams.get("topic")).toBe("plain topic");
    expect(r.offers).toHaveLength(1);
    expect(r.offers[0]?.sealed).toBeUndefined();
  });

  it("does not ask an agent whose ENS record names another key, and says why", async () => {
    const fetchImpl = vi.fn();
    const r = await marketOf(
      reads(row("Scout", SEAL_PUB)) as never,
      fetchImpl as never,
      undefined,
      async () => ({ status: "mismatch" }),
    ).quotes("research", { topic: "x" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(r.offers).toHaveLength(0);
    expect(r.problems.join(" ")).toMatch(/ENS name commits to/);
  });

  it("drops a reply that isn't sealed to us rather than trusting plain text from a sealing agent", async () => {
    const fetchImpl = (async () =>
      Response.json({ offers: [{ key: "0x1", title: "x" }] })) as unknown as typeof fetch;
    const r = await marketOf(reads(row("Scout", SEAL_PUB)) as never, fetchImpl).quotes("research", {
      topic: "x",
    });
    expect(r.offers).toHaveLength(0);
  });
});
