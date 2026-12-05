import type { MandateClient } from "@app/mandates";
import { toErc8183Job } from "@app/mandates";
import { Hono } from "hono";
import type { Hex } from "viem";
import { type PublicReadOptions, publicRead } from "../net/public-read";

type Registry = Pick<MandateClient, "getEscrow" | "getMandate">;

/**
 * GET /market/jobs/:escrowId/erc8183: a hire's escrow in the shape of an ERC-8183 job (client,
 * provider, evaluator, budget, deliverable, status), read from the registry. Public, like the
 * escrow itself. docs/erc-8183.md says what maps and what doesn't.
 */
export function jobRoutes(d: {
  registry: Registry;
  registryAddress?: string;
  limits?: PublicReadOptions;
}) {
  const app = new Hono();
  // Two RPC reads per call, for anyone: a small limit per visitor and a short cache.
  app.use("/market/jobs/*", publicRead(d.limits));
  app.get("/market/jobs/:escrowId/erc8183", async (c) => {
    const id = c.req.param("escrowId");
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return c.json({ error: "not an escrow id" }, 400);
    try {
      const escrow = await d.registry.getEscrow(id as Hex);
      if (escrow.state === "none") return c.json({ error: "no such escrow" }, 404);
      const mandate = await d.registry.getMandate(escrow.mandateId);
      const job = toErc8183Job(id as Hex, escrow, mandate);
      return c.json({ standard: "ERC-8183", registry: d.registryAddress ?? null, job });
    } catch {
      return c.json({ error: "the registry could not be read" }, 502);
    }
  });
  return app;
}
