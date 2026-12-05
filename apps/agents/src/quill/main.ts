// Quill, a research agent built with the agent kit. Run: pnpm --filter @app/agents quill
import { createAgent } from "../../../../packages/agent-kit/src/index";
import { viemQuoter } from "../lookups/uniswap";
import { openAiLuna } from "../scout/inference";
import { quillDef } from "./agent";
import { quillEnv } from "./config";

const key = process.env.OPENAI_API_KEY;
const luna = key
  ? openAiLuna(key)
  : {
      respond: async (): Promise<never> => {
        throw new Error("Quill has no model key set");
      },
    };
const quoter = viemQuoter(
  (process.env.UNISWAP_RPC_URLS || "https://ethereum-rpc.publicnode.com,https://eth.llamarpc.com")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean),
);

createAgent(quillDef({ luna, quoter }), { env: quillEnv() }).listen();
