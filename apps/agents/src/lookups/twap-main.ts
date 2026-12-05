// The Uniswap TWAP agent, a lookup agent. Run: pnpm --filter @app/agents uniswap-twap
import { serve } from "@hono/node-server";
import { startUniswapTwap } from "./service";
import { loadTwapConfig } from "./twap";

const config = loadTwapConfig();
const { app, agent } = await startUniswapTwap(config);
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`${config.name} (${agent.address}) on ${config.publicUrl}`),
);
