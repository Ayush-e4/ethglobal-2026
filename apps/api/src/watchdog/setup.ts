import { sepoliaClient } from "@app/ens";
import { createClient, hashscan, loadConfig, Mirror, NETWORKS, transferHbar } from "@app/hedera";
import { privateKeyToAccount } from "viem/accounts";
import { limitsFromEnv, watchedFromEnv } from "./accounts";
import { createWatchdog, type Watchdog } from "./watchdog";

type Env = Record<string, string | undefined>;

/**
 * The gas watchdog from env (docs/deploy.md, "Gas watchdog").
 * WATCHDOG=off: nothing. Unset: watch only (balances on /status, warnings in the log).
 * WATCHDOG=on: also tops up from the operator (HEDERA_ACCOUNT_ID + HEDERA_PRIVATE_KEY).
 */
export function watchdogFromEnv(e: Env = process.env, log = (l: string) => console.error(l)) {
  if (e.WATCHDOG === "off") return null;
  let cfg: ReturnType<typeof loadConfig>;
  try {
    cfg = loadConfig(e);
  } catch {
    return null;
  }
  const limits = limitsFromEnv(e);
  const watched = watchedFromEnv(e, limits);
  if (watched.length === 0) return null;
  const mirror = new Mirror(NETWORKS[cfg.network].mirrorUrl);
  const op = cfg.roles.operator;
  const on = e.WATCHDOG === "on";
  if (on && !op) log("watchdog: WATCHDOG=on but no operator key, so it only watches");
  const links = hashscan(cfg.network);
  const swapKey = e.SWAP_PRIVATE_KEY;
  const ethAddress = swapKey
    ? privateKeyToAccount((swapKey.startsWith("0x") ? swapKey : `0x${swapKey}`) as `0x${string}`)
        .address
    : undefined;
  const minutes = (v: string | undefined, d: number) => (Number(v) > 0 ? Number(v) : d);
  const dog: Watchdog = createWatchdog({
    watched,
    balanceOf: async (id) => (await mirror.balances(id))?.tinybars ?? null,
    transfer:
      on && op
        ? async (to, tinybars, memo) => {
            const client = createClient(cfg.network, op);
            try {
              return await transferHbar(client, {
                from: op.id,
                to,
                hbar: Number(tinybars) / 1e8,
                memo,
              });
            } finally {
              client.close();
            }
          }
        : undefined,
    reserve: limits.reserve,
    cooldownMs: minutes(e.WATCHDOG_COOLDOWN_MIN, 30) * 60_000,
    eth: ethAddress
      ? {
          address: ethAddress,
          floor: Number(e.WATCHDOG_ETH_FLOOR) > 0 ? Number(e.WATCHDOG_ETH_FLOOR) : 0.005,
          balanceWei: () => sepoliaClient().getBalance({ address: ethAddress }),
        }
      : undefined,
    log,
    hashscanTx: links.tx,
  });
  const every = minutes(e.WATCHDOG_INTERVAL_MIN, 5) * 60_000;
  const run = () =>
    void dog.tick().catch((err) => log(`watchdog: tick failed: ${String(err).slice(0, 160)}`));
  return {
    dog,
    start() {
      log(
        `watchdog: watching ${watched.length} accounts every ${every / 60_000} min, top-ups ${on && op ? "on" : "off"}`,
      );
      setTimeout(run, 10_000).unref();
      setInterval(run, every).unref();
    },
  };
}
