// Uniswap Swap, the swap agent. Run: pnpm --filter @app/agents swap
import { serve } from "@hono/node-server";
import { loadSwapConfig } from "./config";
import { startSwap } from "./service";

const config = loadSwapConfig();
const { app, agent } = startSwap(config);
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`${config.name} (${agent.address}) on ${config.publicUrl}, swapping on Sepolia`),
);
