import { describe, expect, it, vi } from "vitest";
import { runSetup, type SetupOps } from "./setup";

const USDC = "0.0.429274";
const HBAR = 100_000_000n;
const link = { account: (id: string) => `acct/${id}`, tx: (id: string) => `tx/${id}` };

function run(
  env: Record<string, string>,
  o: { dry?: boolean; balance?: { tinybars: bigint; tokens: Record<string, bigint> } | null } = {},
) {
  const written: Record<string, string> = {};
  const ops: SetupOps = {
    balances: vi.fn(async () => o.balance ?? null),
    createAccount: vi.fn(async () => ({ id: "0.0.777", tx: "0.0.1@1.1" })),
    topUp: vi.fn(async () => "0.0.1@2.2"),
    associate: vi.fn(async () => "0.0.1@3.3"),
  };
  const lines: string[] = [];
  const done = runSetup({
    env,
    name: "My Agent",
    usdcTokenId: USDC,
    dry: o.dry,
    ops,
    link,
    writeEnv: (e) => Object.assign(written, e),
    log: (l) => lines.push(l),
  });
  return { done, ops, written, lines };
}

describe("setup-agent", () => {
  it("a new agent: makes the key, its Hedera account for that key, and associates USDC", async () => {
    const t = run({});
    const r = await t.done;
    expect(t.written.AGENT_PRIVATE_KEY).toMatch(/^0x[0-9a-f]{64}$/);
    expect(t.written.AGENT_ACCOUNT_ID).toBe("0.0.777");
    expect(t.ops.createAccount).toHaveBeenCalledWith(
      t.written.AGENT_PRIVATE_KEY?.slice(2), // the account is made for THIS key (raw, no 0x)
      30,
      "My Agent agent",
    );
    expect(t.ops.associate).toHaveBeenCalledOnce();
    expect(r.address).toMatch(/^0x/);
    expect(t.lines.join("\n")).not.toContain(t.written.AGENT_PRIVATE_KEY as string); // never printed
  });

  it("--dry-run reads but never sends or writes", async () => {
    const t = run({}, { dry: true });
    const r = await t.done;
    expect(r.actions).toHaveLength(3);
    expect(t.lines.filter((l) => l.startsWith("would: "))).toHaveLength(3);
    expect(t.written).toEqual({});
    for (const op of [t.ops.createAccount, t.ops.topUp, t.ops.associate])
      expect(op).not.toHaveBeenCalled();
  });

  it("re-running does nothing when it is set up: no second account, no top-up", async () => {
    const key = `0x${"11".repeat(32)}`;
    const t = run(
      { AGENT_PRIVATE_KEY: key, AGENT_ACCOUNT_ID: "0.0.777" },
      { balance: { tinybars: 20n * HBAR, tokens: { [USDC]: 0n } } },
    );
    const r = await t.done;
    expect(r.actions).toEqual([]);
    for (const op of [t.ops.createAccount, t.ops.topUp, t.ops.associate])
      expect(op).not.toHaveBeenCalled();
  });

  it("tops up an account running low on HBAR", async () => {
    const t = run(
      { AGENT_PRIVATE_KEY: `0x${"11".repeat(32)}`, AGENT_ACCOUNT_ID: "0.0.777" },
      { balance: { tinybars: 2n * HBAR, tokens: { [USDC]: 0n } } },
    );
    await t.done;
    expect(t.ops.topUp).toHaveBeenCalledWith("0.0.777", 30);
    expect(t.ops.createAccount).not.toHaveBeenCalled();
  });
});
