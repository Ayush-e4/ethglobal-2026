import { describe, expect, it } from "vitest";
import { SHIKIGAMI_KEYS, textRecords } from "./profile";
import type { EnsReads } from "./reader";
import { sealKeyCheck } from "./seal-key";
import { verifyAgentName } from "./verify";

const FP = `sha256:${"ab".repeat(32)}`;
const reads = (text: string | null | Error): EnsReads => ({
  text: async () => {
    if (text instanceof Error) throw text;
    return text;
  },
  addr: async () => null,
  data: async () => null,
});

describe("the sealing-key record", () => {
  it("matches the key's fingerprint, case and spaces aside", async () => {
    const r = await sealKeyCheck(reads(` ${FP.toUpperCase()} `), "a.shikigami.eth", FP);
    expect(r).toMatchObject({ ok: true, state: "match", required: false });
  });

  it("flags another key, an unset record and an unreachable ENS differently", async () => {
    expect(await sealKeyCheck(reads(`sha256:${"cd".repeat(32)}`), "a.eth", FP)).toMatchObject({
      ok: false,
      state: "mismatch",
    });
    expect(await sealKeyCheck(reads(null), "a.eth", FP)).toMatchObject({
      ok: false,
      state: "unset",
    });
    expect(await sealKeyCheck(reads(new Error("rpc down")), "a.eth", FP)).toMatchObject({
      ok: null,
      state: "unreachable",
    });
  });

  it("is written with the agent's records when it has a fingerprint, and only then", () => {
    const base = {
      name: "a.shikigami.eth",
      displayName: "A",
      description: "d",
      skill: "s",
      kind: "booking" as const,
      feeUsdc: "0.01",
      address: "0x0000000000000000000000000000000000000001" as const,
      endpoint: "https://x.example/a",
      pageUrl: "https://x.example/agents/0x1",
      usdcTokenId: "0.0.429274",
    };
    expect(textRecords(base)[SHIKIGAMI_KEYS.seal]).toBeUndefined();
    expect(textRecords({ ...base, sealFingerprint: FP })[SHIKIGAMI_KEYS.seal]).toBe(FP);
  });

  it("is a check on a verification, never a required one", async () => {
    const v = await verifyAgentName(
      {
        ens: reads(FP),
        registry: { ownerOf: async () => "0x0000000000000000000000000000000000000002" },
      },
      {
        name: "a.shikigami.eth",
        signer: "0x0000000000000000000000000000000000000001",
        agentId: 1n,
        sealFingerprint: FP,
      },
    );
    const seal = v.checks.find((c) => c.id === "seal");
    expect(seal).toMatchObject({ ok: true, required: false });
    expect(v.status).toBe("mismatch"); // the name still has to resolve to the key: the seal check adds nothing to that
  });
});
