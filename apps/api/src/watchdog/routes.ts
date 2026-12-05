import { Hono } from "hono";
import type { Watchdog } from "./watchdog";

/** GET /status/balances: each gas account's HBAR, its floor, the last top-up, and the swap wallet's ETH. */
export function watchdogRoutes(dog: Watchdog | null) {
  const app = new Hono();
  app.get("/status/balances", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(dog ? { enabled: true, ...dog.snapshot() } : { enabled: false });
  });
  return app;
}
