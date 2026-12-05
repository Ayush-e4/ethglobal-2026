import type { Card } from "@app/shared";
import type { Item } from "../types";

/**
 * The hosted code interpreter: which containers a turn started (each is billed once, $0.03, and
 * counted against the daily caps), and the files its code made, as links the app can show.
 */

/** Container ids in these items' code interpreter calls. */
export function containersIn(items: Item[]): Set<string> {
  const ids = new Set<string>();
  for (const it of items)
    if (it.type === "code_interpreter_call" && typeof it.container_id === "string")
      ids.add(it.container_id);
  return ids;
}

/** How many containers in `output` are new (not in `seen`); adds them to `seen`. */
export function newContainers(output: Item[], seen: Set<string>): number {
  let n = 0;
  for (const id of containersIn(output))
    if (!seen.has(id)) {
      seen.add(id);
      n++;
    }
  return n;
}

const ID = /^[A-Za-z0-9_-]{1,80}$/;

type Annotation = { type?: string; container_id?: string; file_id?: string; filename?: string };

/** The files an answer pointed to (container file citations), once each. */
export function codeFiles(items: Item[]): { containerId: string; fileId: string; name: string }[] {
  const seen = new Map<string, { containerId: string; fileId: string; name: string }>();
  for (const it of items) {
    if (it.type !== "message") continue;
    for (const p of (it.content as { annotations?: Annotation[] }[] | undefined) ?? [])
      for (const a of p.annotations ?? [])
        if (
          a.type === "container_file_citation" &&
          a.container_id &&
          a.file_id &&
          ID.test(a.container_id) &&
          ID.test(a.file_id) &&
          !seen.has(a.file_id)
        )
          seen.set(a.file_id, {
            containerId: a.container_id,
            fileId: a.file_id,
            name: (a.filename || a.file_id).split("/").pop()?.slice(0, 120) || a.file_id,
          });
  }
  return withoutAutoCopies([...seen.values()]);
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const AUTO = /^cfile_[0-9a-f]+\.[a-z0-9]+$/i; // a plot shown by the code, named after its file id

/**
 * A chart the code both displayed and saved comes back twice: once as an automatic image named
 * after its file id, once under the name the code gave it. Keep the named one.
 */
export function withoutAutoCopies<T extends { containerId: string; name: string }>(
  files: T[],
): T[] {
  return files.filter(
    (f) =>
      !(AUTO.test(f.name) && IMAGE.test(f.name)) ||
      !files.some(
        (g) =>
          g !== f && g.containerId === f.containerId && IMAGE.test(g.name) && !AUTO.test(g.name),
      ),
  );
}

/** Code containers expire after about 20 idle minutes, and their files with them. */
export const CODE_FILE_TTL_MS = 20 * 60_000;

/** A card with a download link per file (served by brain/routes/files.ts), or null. */
export function filesCard(items: Item[], now: Date): Card | null {
  const files = codeFiles(items).slice(0, 6);
  if (files.length === 0) return null;
  return {
    type: "files",
    files: files.map((f) => ({
      name: f.name,
      url: `/api/code-files/${f.containerId}/${f.fileId}`,
    })),
    expiresAt: new Date(now.getTime() + CODE_FILE_TTL_MS).toISOString(),
  };
}
