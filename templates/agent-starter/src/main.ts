// Run: pnpm --filter <this agent> start
import { createAgent } from "@app/agent-kit";
import { summariser } from "./agent";

createAgent(summariser).listen();
