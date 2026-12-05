// Scout, a research agent that runs a business. Run: pnpm --filter @app/agents scout
import { serve } from "@hono/node-server";
import { loadScoutConfig } from "./config";
import { startScout } from "./service";

const config = loadScoutConfig();
const { app, agent } = await startScout(config);
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`${config.name} (${agent.address}) on ${config.publicUrl}`),
);
