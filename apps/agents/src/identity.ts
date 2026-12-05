import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { agentCard, Erc8004Client, hashscanToken } from "@app/erc8004";
import type { Form } from "@app/shared";
import type { Hono } from "hono";
import type { LocalAccount } from "viem";
import { a2aCard } from "./a2a";
import { a2aRoutes } from "./a2a-rpc/routes";
import type { TaskRecord } from "./a2a-rpc/types";
import { ensNameOf } from "./ens";
import type { AgentSealing } from "./sealing";
import { JsonStore } from "./store";

/**
 * The agent's ERC-8004 identity on Hedera: an NFT in the official IdentityRegistry that its own
 * key owns, pointing at its agent card (served at /.well-known/agent-card.json). Registered once
 * (the id is kept in the data dir); if its address changes (a deploy), the pointer is updated.
 * Optional: without it the agent still works.
 */
export function agentIdentity(d: {
  id: string;
  name: string;
  description: string;
  publicUrl: string;
  ens?: string; // its ENS name, if the fleet has one: the card says which name is the agent's
  // For the A2A part of its card (agents pass their config, so these come along): all optional.
  skill?: string;
  title?: string;
  feeUsd?: string;
  form?: Form;
  accountId?: string;
  booksTopicId?: string;
  registryId?: string;
  network?: string;
  dataDir: string;
  agent: LocalAccount;
  sealing?: AgentSealing; // its sealing key: the card publishes it (docs/sealed-jobs.md)
  erc8004?: Pick<Erc8004Client, "register" | "setAgentURI" | "registeredId" | "tokenURI">;
  log?: (line: string) => void;
}) {
  const file = `${d.dataDir}/${d.id}-erc8004.json`;
  const uri = `${d.publicUrl}/.well-known/agent-card.json`;
  const log = d.log ?? ((l: string) => console.log(l));
  let saved: { agentId: string; uri: string } | null = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : null;

  const ens = d.ens ?? ensNameOf(d.name);
  const card = (lookup = false) => ({
    // ERC-8004 registration-v1 and A2A AgentCard in one document: their fields don't overlap.
    ...agentCard({
      name: d.name,
      description: d.description,
      endpoint: d.publicUrl,
      agentId: saved?.agentId,
      ens,
      a2a: uri,
    }),
    ...a2aCard({
      ...d,
      address: d.agent.address,
      ens,
      agentId: saved?.agentId,
      lookup,
      ...(d.sealing
        ? { sealKey: d.sealing.publicKey, sealFingerprint: d.sealing.fingerprint }
        : {}),
    }),
  });

  return {
    card: () => card(),
    routes(app: Hono) {
      // A lookup agent (it serves GET /answer) is paid per answer, not quoted and booked.
      const lookup = app.routes.some((r) => r.method === "GET" && r.path === "/answer");
      app.get("/.well-known/agent-card.json", (c) => c.json(card(lookup)));
      // The A2A JSON-RPC endpoint, paid with the a2a-x402 extension. It calls the routes above.
      // Without the agent's form it would strip every field of the input: then no A2A at all.
      if (!d.form) {
        console.error(`${d.name}: no form given to its identity, so no A2A endpoint`);
        return;
      }
      a2aRoutes(app, {
        tasks: new JsonStore<TaskRecord>(`${d.dataDir}/${d.id}-a2a-tasks.json`, {
          // Unpaid or finished tasks go after a day; paid ones (an escrow) stay; never past 5000.
          expired: (r) =>
            !r.escrowId && Date.parse(r.task.status.timestamp) + 86_400_000 < Date.now(),
          max: 5000,
        }),
        form: d.form,
        skill: d.skill ?? d.id,
        publicUrl: d.publicUrl,
        network: d.network,
        sealing: d.sealing,
      });
    },
    async ensure() {
      const reg = d.erc8004 ?? new Erc8004Client();
      try {
        // Registered before but not written down (a send that timed out, a fresh deploy's
        // empty data dir): use that identity, never a second one.
        const found = saved ? null : await reg.registeredId(d.agent.address);
        if (found !== null) {
          saved = { agentId: found.toString(), uri: String(await reg.tokenURI(found)) };
          writeFileSync(file, JSON.stringify(saved));
          log(`${d.name}: found its ERC-8004 agent #${found} on Hedera`);
        }
        if (!saved) {
          const r = await reg.register(d.agent, uri);
          saved = { agentId: r.agentId.toString(), uri };
          writeFileSync(file, JSON.stringify(saved));
          log(`${d.name}: ERC-8004 agent #${r.agentId} on Hedera: ${hashscanToken(r.agentId)}`);
        } else if (saved.uri !== uri) {
          await reg.setAgentURI(d.agent, BigInt(saved.agentId), uri);
          saved = { ...saved, uri };
          writeFileSync(file, JSON.stringify(saved));
          log(`${d.name}: ERC-8004 agent #${saved.agentId} now points at ${uri}`);
        }
      } catch (err) {
        log(`${d.name}: ERC-8004 identity not updated: ${String(err).slice(0, 160)}`);
      }
      return saved;
    },
  };
}
