import { ERC8004 } from "@app/erc8004";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { accountsKey, encodeAccounts, encodeProof, proofKey } from "./accounts-codec";
import { ttlCache } from "./cache";
import { consentValid, signConsent } from "./consent";
import { interopAddress, registrationKey } from "./erc7930";
import { assertHirable, EnsMismatchError, verifyAgentName } from "./index";
import { agentEnsName, agentLabel, cleanName } from "./names";
import { HEDERA_CHAIN_ID, parsePaymentPreference, paymentPreference } from "./payment";
import { type AgentProfile, dataRecords, textRecords } from "./profile";
import type { EnsReads } from "./reader";

describe("ERC-7930 and the ENSIP-25/31 formats", () => {
  it("encodes the addresses ENSIP-25 and ENSIP-31 give as examples", () => {
    expect(interopAddress(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432")).toBe(
      "0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432",
    );
    expect(
      registrationKey(interopAddress(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"), 167),
    ).toBe("agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]");
    // ENSIP-31's record: USDC on Ethereum, USDC on Base, native ETH on Ethereum.
    const rec =
      "0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb480001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda0291300010000010100" as Hex;
    expect(parsePaymentPreference(rec)).toEqual([
      { chainId: 1, token: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" },
      { chainId: 8453, token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
      { chainId: 1, token: null },
    ]);
    expect(interopAddress(1)).toBe("0x00010000010100");
  });

  it("our payment preference is USDC on Hedera, from the token id", () => {
    const rec = paymentPreference("0.0.429274");
    expect(parsePaymentPreference(rec)).toEqual([
      { chainId: 296, token: "0x0000000000000000000000000000000000068cda" },
    ]);
    expect(parsePaymentPreference("0x0001")).toBeNull();
  });
});

describe("names", () => {
  it("makes labels and names from an agent's name, and refuses what isn't a name", () => {
    expect(agentLabel("Bank Check")).toBe("bank-check");
    expect(agentEnsName("StayWise", "Shikigami.eth")).toBe("staywise.shikigami.eth");
    expect(cleanName("StayWise.Shikigami.eth")).toBe("staywise.shikigami.eth");
    expect(cleanName("0x1234")).toBeNull();
    expect(cleanName("nodots")).toBeNull();
    expect(() => agentLabel("!!!")).toThrow();
  });
});

const agent = privateKeyToAccount(generatePrivateKey());
const NAME = "staywise.shikigami.eth";
const REG = interopAddress(ERC8004.chainId, ERC8004.identity);
const profile: AgentProfile = {
  name: NAME,
  displayName: "StayWise",
  description: "Books hotel rooms in India.",
  skill: "hotels",
  kind: "booking",
  feeUsdc: "0.02",
  address: agent.address,
  hederaAccount: "0.0.123",
  endpoint: "https://staywise.example",
  pageUrl: "https://app.example/agents/0x1",
  mcpUrl: "https://app.example/mcp",
  agentId: "157",
  usdcTokenId: "0.0.429274",
};

describe("an agent's records", () => {
  it("are built from its profile: nothing typed in", () => {
    const t = textRecords(profile);
    expect(t[registrationKey(REG, 157)]).toBe("1");
    expect(t["agent-endpoint[mcp]"]).toBe("https://app.example/mcp");
    expect(t["agent-endpoint[x402]"]).toBe("https://staywise.example");
    expect(t["agent-context"]).toContain("agent #157");
    expect(
      Object.keys(textRecords({ ...profile, agentId: undefined, mcpUrl: undefined })),
    ).not.toContain("agent-endpoint[mcp]");
    expect(Object.keys(dataRecords(profile, null))).toEqual(["payment-preference"]);
  });

  it("carry an account's signed consent that only its own key can give", async () => {
    const c = {
      name: NAME,
      recordsChainId: 11155111,
      accountChainId: HEDERA_CHAIN_ID,
      account: agent.address,
      expiresAt: 2_000_000_000n,
    };
    const sig = await signConsent(agent, c);
    expect(await consentValid(c, sig, 1_990_000_000)).toBe(true);
    expect(await consentValid(c, sig, 2_000_000_001)).toBe(false); // expired
    expect(await consentValid({ ...c, name: "evil.shikigami.eth" }, sig, 1_990_000_000)).toBe(
      false,
    );
    expect(await consentValid({ ...c, expiresAt: 3_000_000_000n }, sig, 1_990_000_000)).toBe(false);
    const other = privateKeyToAccount(generatePrivateKey());
    await expect(signConsent(other, c)).rejects.toThrow();
  });
});

/** ENS as a map of records, and a registry as a map of owners: no network. */
function fakes(o: {
  addr?: Address | null;
  registered?: boolean;
  owner?: Address;
  data?: Record<string, Hex>;
  down?: boolean;
}) {
  const ens: EnsReads = {
    async text(_n, key) {
      if (o.down) throw new Error("rpc down");
      return o.registered === false ? null : key === registrationKey(REG, 157) ? "1" : null;
    },
    async addr() {
      if (o.down) throw new Error("rpc down");
      return o.addr === undefined ? agent.address : o.addr;
    },
    async data(_n, key) {
      if (o.down) throw new Error("rpc down");
      return o.data?.[key] ?? null;
    },
  };
  const registry = { ownerOf: vi.fn(async () => o.owner ?? agent.address) };
  return { ens, registry };
}

describe("verifyAgentName (ENSIP-25: name → ERC-8004 → key)", () => {
  const input = { name: NAME, signer: agent.address, agentId: 157n };

  it("verifies a name whose records, registry entry and key agree", async () => {
    const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 86_400);
    const consent = {
      name: NAME,
      recordsChainId: 11155111,
      accountChainId: 296,
      account: agent.address,
      expiresAt,
    };
    const data: Record<string, Hex> = {
      ...dataRecords(profile, { expiresAt, signature: await signConsent(agent, consent) }),
    };
    expect(data[accountsKey(296)]).toBe(encodeAccounts([agent.address]));
    expect(data[proofKey(296, agent.address)]).toBe(
      encodeProof(expiresAt, await signConsent(agent, consent)),
    );
    const v = await verifyAgentName(fakes({ data }), input);
    expect(v.status).toBe("verified");
    expect(v.checks.find((c) => c.id === "consent")?.ok).toBe(true);
    expect(v.checks.find((c) => c.id === "payment")?.ok).toBe(true);
    expect(() => assertHirable(v)).not.toThrow();
  });

  it("is verified without the optional consent and payment records", async () => {
    const v = await verifyAgentName(fakes({}), input);
    expect(v.status).toBe("verified");
    expect(v.checks.find((c) => c.id === "consent")?.ok).toBe(false);
  });

  it("refuses a name that resolves to someone else's key", async () => {
    const v = await verifyAgentName(
      fakes({ addr: privateKeyToAccount(generatePrivateKey()).address }),
      input,
    );
    expect(v.status).toBe("mismatch");
    expect(v.reason).toContain("not the agent's key");
    expect(() => assertHirable(v)).toThrow(EnsMismatchError);
  });

  it("refuses a name with no registration record, or a registry entry owned by another key", async () => {
    expect((await verifyAgentName(fakes({ registered: false }), input)).status).toBe("mismatch");
    const other = privateKeyToAccount(generatePrivateKey()).address;
    expect((await verifyAgentName(fakes({ owner: other }), input)).status).toBe("mismatch");
  });

  it("refuses a name when the agent has no ERC-8004 identity, or isn't a name", async () => {
    expect((await verifyAgentName(fakes({}), { ...input, agentId: null })).status).toBe("mismatch");
    expect((await verifyAgentName(fakes({}), { ...input, name: "nope" })).status).toBe("mismatch");
  });

  it("is 'unreachable', not a mismatch, when ENS can't be asked: hiring goes on, unless strict", async () => {
    const v = await verifyAgentName(fakes({ down: true }), input);
    expect(v.status).toBe("unreachable");
    expect(() => assertHirable(v)).not.toThrow();
    expect(() => assertHirable(v, { strict: true })).toThrow(EnsMismatchError);
  });
});

describe("ttlCache", () => {
  it("shares one lookup, and keeps results only as long as asked", async () => {
    let t = 0;
    const load = vi.fn(async () => (load.mock.calls.length < 3 ? "x" : "y"));
    const c = ttlCache<string>(
      (v) => (v === "x" ? 1000 : 0),
      () => t,
    );
    const [a, b] = await Promise.all([c.get("k", load), c.get("k", load)]);
    expect([a, b, load.mock.calls.length]).toEqual(["x", "x", 1]);
    t = 999;
    await c.get("k", load);
    expect(load).toHaveBeenCalledTimes(1);
    t = 1001;
    await c.get("k", load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
