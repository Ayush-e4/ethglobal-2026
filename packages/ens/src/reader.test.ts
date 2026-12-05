import { encodeAbiParameters, type PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { viemEnsReads } from "./reader";

describe("viemEnsReads.data", () => {
  const value = "0x00010000020128140000000000000000000000000000000000068cda";
  const client = (readContract: (a: { address: string }) => Promise<unknown>) =>
    ({
      chain: { contracts: { ensUniversalResolver: { address: "0xUR" } } },
      readContract,
      getEnsResolver: async () => "0xRESOLVER",
      getEnsText: async () => null,
    }) as unknown as PublicClient;

  it("reads through the Universal Resolver (a PermissionedResolver reverts when called directly)", async () => {
    const wrapped = encodeAbiParameters([{ type: "bytes" }], [value]);
    const reads = viemEnsReads(
      client(async (a) => {
        if (a.address !== "0xUR") throw new Error("reverted");
        return [wrapped, "0xRESOLVER"];
      }),
    );
    expect(await reads.data("scout.shikigami.eth", "payment-preference")).toBe(value);
  });

  it("is null when nothing is there", async () => {
    const reads = viemEnsReads(
      client(async () => {
        throw new Error("reverted");
      }),
    );
    expect(await reads.data("scout.shikigami.eth", "nope")).toBeNull();
  });
});
