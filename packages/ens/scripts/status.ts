// Read-only: for every agent on the market, does its ENS name resolve and verify (ENSIP-25)?
// Needs no wallet. APP_ORIGIN (or MARKET_URL) and ENS_PARENT_NAME; SEPOLIA_RPC_URL if you have one.
//   pnpm --filter @app/ens ens:status
import { ensVerifier } from "@app/ens";
import { need } from "./lib";
import { loadProfiles } from "./profiles";

const profiles = await loadProfiles(need("ENS_PARENT_NAME").toLowerCase());
const ens = ensVerifier();
for (const p of profiles) {
  const v = await ens.verify({ name: p.name, signer: p.address, endpoint: p.endpoint });
  console.log(`${v.status.padEnd(11)} ${p.name}  (agent #${v.agentId ?? "none"})`);
  for (const c of v.checks)
    console.log(`  ${c.ok === true ? "ok " : c.ok === false ? "NO " : "?? "} ${c.id}: ${c.note}`);
}
