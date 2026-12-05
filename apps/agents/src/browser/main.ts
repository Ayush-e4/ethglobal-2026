// Browse, the browser agent. Run: pnpm --filter @app/agents browse
import { serve } from "@hono/node-server";
import { loadBrowseConfig } from "./config";
import { startBrowse } from "./service";

const config = loadBrowseConfig();
const { app, agent, close } = await startBrowse(config);
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`${config.name} (${agent.address}) on ${config.publicUrl}, driver ${config.driver}`),
);
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.once(sig, () => void close().finally(() => process.exit(0)));
