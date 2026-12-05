// The Uniswap price agent, a lookup agent. Run: pnpm --filter @app/agents uniswap-price
import { serve } from "@hono/node-server";
import { startUniswapPrice } from "./service";
import { loadUniswapPriceConfig } from "./uniswap";

const config = loadUniswapPriceConfig();
const { app, agent } = await startUniswapPrice(config);
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`${config.name} (${agent.address}) on ${config.publicUrl}`),
);
