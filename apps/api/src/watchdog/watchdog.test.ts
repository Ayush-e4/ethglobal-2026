import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, limitsFromEnv, watchedFromEnv } from "./accounts";
import { createWatchdog, type Deps } from "./watchdog";

const H = 100_000_000n;
const agent = { id: "0.0.7", label: "Scout", tier: "agent" as const, floor: 15, target: 40 };
const funder = { id: "0.0.1", label: "Operator", tier: "funder" as const, floor: 20, target: 20 };

function setup(balances: Record<string, bigint>, over: Partial<Deps> = {}) {
  const sent: { to: string; tiny: bigint }[] = [];
  const alerts: string[] = [];
  let t = 1_000_000;
  const d: Deps = {
    watched: [funder, agent],
    balanceOf: async (id) => balances[id] ?? null,
    transfer: async (to, tiny) => {
      sent.push({ to, tiny });
      return `tx${sent.length}`;
    },
    reserve: 20,
    cooldownMs: 30 * 60_000,
    alert: (m) => void alerts.push(m),
    now: () => t,
    ...over,
  };
  return { dog: createWatchdog(d), sent, alerts, advance: (ms: number) => (t += ms) };
}

describe("watchdog top-ups", () => {
  it("tops an account below its floor up to its target", async () => {
    const { dog, sent } = setup({ "0.0.1": 500n * H, "0.0.7": 10n * H });
    await dog.tick();
    expect(sent).toEqual([{ to: "0.0.7", tiny: 30n * H }]);
    expect(dog.snapshot().accounts[1]?.lastTopUp).not.toBeNull();
  });

  it("leaves accounts at or above the floor alone", async () => {
    const { dog, sent } = setup({ "0.0.1": 500n * H, "0.0.7": 15n * H });
    await dog.tick();
    expect(sent).toEqual([]);
    expect(dog.snapshot().accounts[1]?.status).toBe("ok");
  });

  it("never takes the funder under its reserve", async () => {
    const { dog, sent } = setup({ "0.0.1": 40n * H, "0.0.7": 10n * H });
    await dog.tick();
    // wants 30, only 20 spare: sends 20, which lifts the account to 30 (above its floor)
    expect(sent).toEqual([{ to: "0.0.7", tiny: 20n * H }]);
  });

  it("warns, and sends nothing, when the funder can't even reach the floor", async () => {
    const { dog, sent, alerts } = setup({ "0.0.1": 22n * H, "0.0.7": 5n * H });
    await dog.tick();
    await dog.tick();
    expect(sent).toEqual([]);
    expect(alerts).toHaveLength(1); // once per spell, not per tick
    expect(alerts[0]).toContain("Fund the operator");
  });

  it("tops up at most once per cooldown", async () => {
    const { dog, sent, advance } = setup({ "0.0.1": 500n * H, "0.0.7": 10n * H });
    await dog.tick();
    advance(5 * 60_000);
    await dog.tick(); // mirror still shows it low
    expect(sent).toHaveLength(1);
    advance(30 * 60_000);
    await dog.tick();
    expect(sent).toHaveLength(2);
  });

  it("a failing transfer is not retried every tick", async () => {
    let calls = 0;
    const { dog } = setup(
      { "0.0.1": 500n * H, "0.0.7": 10n * H },
      {
        transfer: async () => {
          calls++;
          throw new Error("boom");
        },
      },
    );
    await dog.tick();
    await dog.tick();
    expect(calls).toBe(1);
  });

  it("only watches when there is no transfer", async () => {
    const { dog, sent, alerts } = setup(
      { "0.0.1": 500n * H, "0.0.7": 1n * H },
      { transfer: undefined },
    );
    await dog.tick();
    expect(sent).toEqual([]);
    expect(alerts).toHaveLength(1);
    expect(dog.snapshot()).toMatchObject({ topUps: false });
    expect(dog.snapshot().accounts[1]?.status).toBe("low");
  });

  it("shares the funder's money across accounts in one tick", async () => {
    const b = { id: "0.0.8", label: "Browse", tier: "agent" as const, floor: 15, target: 40 };
    const { dog, sent, alerts } = setup(
      { "0.0.1": 50n * H, "0.0.7": 10n * H, "0.0.8": 10n * H },
      { watched: [funder, agent, b] },
    );
    await dog.tick();
    expect(sent).toEqual([{ to: "0.0.7", tiny: 30n * H }]); // only the reserve is left for Browse
    expect(alerts).toHaveLength(1);
  });

  it("marks an unreadable account unknown", async () => {
    const { dog, sent } = setup(
      { "0.0.1": 500n * H },
      {
        balanceOf: async (id) => {
          if (id === "0.0.7") throw new Error("x");
          return 500n * H;
        },
      },
    );
    await dog.tick();
    expect(sent).toEqual([]);
    expect(dog.snapshot().accounts[1]?.status).toBe("unknown");
  });
});

describe("swap wallet ETH", () => {
  const eth = (wei: bigint) => ({ address: "0xabc", floor: 0.005, balanceWei: async () => wei });
  it("warns below the floor, no top-up", async () => {
    const { dog, sent, alerts } = setup(
      { "0.0.1": 500n * H, "0.0.7": 50n * H },
      { eth: eth(3_000_000_000_000_000n) },
    );
    await dog.tick();
    expect(sent).toEqual([]);
    expect(alerts[0]).toContain("Sepolia ETH");
    expect(dog.snapshot().eth).toMatchObject({ status: "low", balance: 0.003 });
  });
  it("is ok above the floor", async () => {
    const { dog, alerts } = setup(
      { "0.0.1": 500n * H, "0.0.7": 50n * H },
      { eth: eth(20_000_000_000_000_000n) },
    );
    await dog.tick();
    expect(alerts).toEqual([]);
    expect(dog.snapshot().eth?.status).toBe("ok");
  });
});

describe("accounts from env", () => {
  it("collects the funder, infra, agents and the registry, once each", () => {
    const l = limitsFromEnv({});
    expect(l).toEqual(DEFAULT_LIMITS);
    const w = watchedFromEnv(
      {
        HEDERA_ACCOUNT_ID: "0.0.1",
        RELAYER_ACCOUNT_ID: "0.0.2",
        SCOUT_ACCOUNT_ID: "0.0.3",
        SWAP_ACCOUNT_ID: "0.0.3",
        MANDATE_REGISTRY_ID: "0.0.4",
        BAD_ACCOUNT_ID: "nope",
      },
      l,
    );
    expect(w.map((x) => [x.id, x.tier, x.floor, x.target])).toEqual([
      ["0.0.1", "funder", 20, 20],
      ["0.0.2", "infra", 20, 50],
      ["0.0.3", "agent", 15, 40],
      ["0.0.4", "infra", 20, 50],
    ]);
  });
  it("reads overrides and keeps target above floor", () => {
    expect(
      limitsFromEnv({ WATCHDOG_AGENT_FLOOR: "30", WATCHDOG_AGENT_TARGET: "10" }),
    ).toMatchObject({
      agentFloor: 30,
      agentTarget: 31,
    });
  });
});
