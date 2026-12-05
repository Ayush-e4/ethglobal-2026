import type { Watched } from "./accounts";

const TINY = 100_000_000;
const hbar = (t: bigint) => Number(t) / TINY;
const toTiny = (h: number) => BigInt(Math.round(h * TINY));

export interface Row {
  id: string;
  label: string;
  tier: string;
  /** HBAR, or null when the mirror node couldn't be read. */
  balance: number | null;
  floor: number;
  status: "ok" | "low" | "unknown";
  /** ISO time of the last top-up this server made. */
  lastTopUp: string | null;
}

export interface EthRow {
  address: string;
  /** ETH, or null when the RPC couldn't be read. */
  balance: number | null;
  floor: number;
  status: "ok" | "low" | "unknown";
}

export interface Deps {
  watched: Watched[];
  /** HBAR balance in tinybars; null if the account doesn't exist. */
  balanceOf(id: string): Promise<bigint | null>;
  /** Sends HBAR from the funder; returns the transaction id. Absent: watch only. */
  transfer?(to: string, tinybars: bigint, memo: string): Promise<string>;
  reserve: number;
  cooldownMs: number;
  eth?: { address: string; floor: number; balanceWei(): Promise<bigint> };
  log?(line: string): void;
  /** Called when something needs a human (funder can't cover, ETH low). */
  alert?(text: string): void | Promise<void>;
  hashscanTx?(txId: string): string;
  now?(): number;
}

/** Reads every gas account's balance each tick and tops up those below their floor. */
export function createWatchdog(d: Deps) {
  const log = d.log ?? (() => {});
  const now = d.now ?? Date.now;
  const lastTop = new Map<string, number>();
  const warned = new Set<string>(); // one alert per low spell, not one per tick
  let rows: Row[] = [];
  let eth: EthRow | null = null;
  let at: string | null = null;

  const warn = (key: string, text: string) => {
    log(`watchdog: ${text}`);
    if (warned.has(key)) return;
    warned.add(key);
    void Promise.resolve(d.alert?.(text)).catch(() => {});
  };

  async function tick(): Promise<void> {
    const bal = new Map<string, bigint | null>();
    for (const w of d.watched) {
      try {
        bal.set(w.id, await d.balanceOf(w.id));
      } catch (e) {
        bal.set(w.id, null);
        log(`watchdog: couldn't read ${w.label} ${w.id}: ${String(e).slice(0, 120)}`);
      }
    }
    const funder = d.watched.find((w) => w.tier === "funder");
    let available = funder ? (bal.get(funder.id) ?? null) : null;
    const reserve = toTiny(d.reserve);

    for (const w of d.watched) {
      if (w.tier === "funder") continue;
      const b = bal.get(w.id);
      if (b == null) continue;
      if (b >= toTiny(w.floor)) {
        warned.delete(w.id);
        continue;
      }
      const need = toTiny(w.target) - b;
      const last = lastTop.get(w.id);
      if (last !== undefined && now() - last < d.cooldownMs) continue;
      if (!d.transfer || !funder || available == null) {
        warn(
          w.id,
          `${w.label} ${w.id} is low (${hbar(b).toFixed(1)} HBAR) and can't be topped up here`,
        );
        continue;
      }
      const spare = available > reserve ? available - reserve : BigInt(0);
      const send = need < spare ? need : spare;
      if (b + send < toTiny(w.floor)) {
        warn(
          `fund:${w.id}`,
          `funder ${funder.id} has ${hbar(available).toFixed(1)} HBAR (keeps ${d.reserve}); can't lift ${w.label} ${w.id} (${hbar(b).toFixed(1)} HBAR) to its ${w.floor} floor. Fund the operator`,
        );
        continue;
      }
      try {
        const tx = await d.transfer(
          w.id,
          send,
          `shikigami watchdog: top up ${w.label}`.slice(0, 100),
        );
        lastTop.set(w.id, now());
        available -= send;
        bal.set(w.id, b + send);
        warned.delete(w.id);
        warned.delete(`fund:${w.id}`);
        log(
          `watchdog: topped up ${w.label} ${w.id} with ${hbar(send)} HBAR ${d.hashscanTx?.(tx) ?? tx}`,
        );
      } catch (e) {
        lastTop.set(w.id, now()); // a failing transfer must not retry every tick either
        warn(`err:${w.id}`, `top-up of ${w.label} ${w.id} failed: ${String(e).slice(0, 160)}`);
      }
    }

    if (funder && available != null && available < reserve)
      warn(
        "funder",
        `the funder ${funder.id} is under its ${d.reserve} HBAR reserve (${hbar(available).toFixed(1)}): fund it`,
      );
    else warned.delete("funder");

    rows = d.watched.map((w) => {
      const b = bal.get(w.id) ?? null;
      const last = lastTop.get(w.id);
      return {
        id: w.id,
        label: w.label,
        tier: w.tier,
        balance: b == null ? null : hbar(b),
        floor: w.floor,
        status: b == null ? "unknown" : b >= toTiny(w.floor) ? "ok" : "low",
        lastTopUp: last === undefined ? null : new Date(last).toISOString(),
      };
    });
    await readEth();
    at = new Date(now()).toISOString();
  }

  async function readEth() {
    if (!d.eth) return;
    try {
      const wei = await d.eth.balanceWei();
      const v = Number(wei) / 1e18;
      const low = v < d.eth.floor;
      eth = { address: d.eth.address, balance: v, floor: d.eth.floor, status: low ? "low" : "ok" };
      if (low)
        warn(
          "eth",
          `Uniswap Swap's Sepolia wallet ${d.eth.address} has ${v.toFixed(4)} ETH (floor ${d.eth.floor}): send it Sepolia ETH`,
        );
      else warned.delete("eth");
    } catch (e) {
      eth = { address: d.eth.address, balance: null, floor: d.eth.floor, status: "unknown" };
      log(`watchdog: couldn't read the Sepolia balance: ${String(e).slice(0, 120)}`);
    }
  }

  return {
    tick,
    /** What GET /status/balances shows. */
    snapshot: () => ({ at, topUps: !!d.transfer, accounts: rows, eth }),
  };
}

export type Watchdog = ReturnType<typeof createWatchdog>;
