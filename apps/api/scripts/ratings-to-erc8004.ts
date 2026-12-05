// Sends every rating not yet on ERC-8004 there too, as feedback from our concierge (the same path
// new ratings take), pointing at the rating on the market's public topic when it's there. Safe to
// re-run: each rating goes once.
// Run: pnpm --filter @app/api ratings-to-erc8004
import { Erc8004Client } from "@app/erc8004";
import { eq, isNull } from "drizzle-orm";
import { privateKeyToAccount } from "viem/accounts";
import { connectDb } from "../src/db/client";
import { hires, marketRatings, quotes } from "../src/db/schema";
import { erc8004Market } from "../src/market/identity";
import { recordPublisher } from "../src/records/publisher";
import { hederaTopic } from "../src/records/topic";

const key = process.env.CONCIERGE_PRIVATE_KEY as `0x${string}` | undefined;
if (!key || !process.env.DATABASE_URL)
  throw new Error("needs CONCIERGE_PRIVATE_KEY and DATABASE_URL");
const { db } = await connectDb(process.env.DATABASE_URL);
const erc8004 = erc8004Market({
  registry: new Erc8004Client(),
  reporter: privateKeyToAccount(key),
});
const pub = recordPublisher(hederaTopic());

const todo = await db
  .select({ r: marketRatings, endpoint: quotes.endpoint })
  .from(marketRatings)
  .innerJoin(hires, eq(hires.id, marketRatings.hireId))
  .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
  .where(isNull(marketRatings.erc8004Tx));
for (const { r, endpoint } of todo) {
  const tx = await erc8004.feedback({
    agent: r.agent,
    endpoint,
    score: r.score,
    recordUrl: pub.link(r.hcsSeq, r.hcsTx)?.hashscan ?? null,
    job: r.escrowId,
  });
  if (tx)
    await db.update(marketRatings).set({ erc8004Tx: tx }).where(eq(marketRatings.hireId, r.hireId));
  console.log(
    `${r.agent.slice(0, 10)}… ${r.score}★ → ${tx ? `https://hashscan.io/testnet/transaction/${tx}` : "not sent (no ERC-8004 identity, or see the error above)"}`,
  );
}
console.log(`${todo.length} rating(s) looked at`);
process.exit(0);
