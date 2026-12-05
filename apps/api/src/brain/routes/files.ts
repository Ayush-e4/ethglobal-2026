import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { currentUser } from "../../auth/current";
import type { Db } from "../../db/client";
import { chats, messageItems } from "../../db/schema";
import type { Luna } from "../types";

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const IMAGE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};
const TEXT: Record<string, string> = {
  csv: "text/csv",
  txt: "text/plain",
  json: "application/json",
};

/**
 * GET /code-files/:container/:file: a file the code interpreter made, for the `files` card. Only
 * for the person whose chat cited it; fetched from OpenAI with our key while its container lives
 * (about 20 idle minutes; then 410). Images show inline; anything else downloads, so nothing the
 * model wrote can run as a page on our origin.
 */
export function codeFileRoutes(db: Db, luna?: Pick<Luna, "containerFile">) {
  const app = new Hono();
  app.get("/code-files/:container/:file", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const container = c.req.param("container");
    const file = c.req.param("file");
    if (!ID.test(container) || !ID.test(file)) return c.json({ error: "not_found" }, 404);
    const cited = {
      content: [
        {
          annotations: [
            { type: "container_file_citation", container_id: container, file_id: file },
          ],
        },
      ],
    };
    const [row] = await db
      .select({ item: messageItems.item })
      .from(messageItems)
      .innerJoin(chats, eq(chats.id, messageItems.chatId))
      .where(
        and(
          eq(chats.userId, user.id),
          sql`${messageItems.item} @> ${JSON.stringify(cited)}::jsonb`,
        ),
      )
      .limit(1);
    if (!row) return c.json({ error: "not_found" }, 404);
    const name = fileName(row.item, file);
    const got = luna?.containerFile ? await luna.containerFile(container, file) : null;
    if (!got) return c.json({ error: "expired" }, 410);
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    const image = IMAGE[ext];
    const safe = name.replace(/[^A-Za-z0-9._-]/g, "_");
    c.header("Content-Type", image ?? TEXT[ext] ?? "application/octet-stream");
    c.header("Content-Disposition", `${image ? "inline" : "attachment"}; filename="${safe}"`);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    c.header("Cache-Control", "private, max-age=600");
    return c.body(got.bytes as Uint8Array<ArrayBuffer>);
  });
  return app;
}

/** The file's name as the answer cited it. */
function fileName(item: unknown, fileId: string): string {
  type A = { file_id?: string; filename?: string };
  const parts = ((item as { content?: { annotations?: A[] }[] }).content ?? []).flatMap(
    (p) => p.annotations ?? [],
  );
  const name = parts.find((a) => a.file_id === fileId)?.filename;
  return name?.split("/").pop()?.slice(0, 120) || fileId;
}
