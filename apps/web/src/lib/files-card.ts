import type { Card } from "@app/shared";

/**
 * Files the code interpreter made (a chart, a CSV), as a card. The shared schema gains this card
 * on the model-loop branch; until it lands here it's typed locally and checked by hand. Each URL
 * is this app's own (/api/code-files/<container>/<file>), owner-only, and lasts about 20 minutes
 * after the code ran (then 410).
 */
export interface FilesCard {
  type: "files";
  files: { name: string; url: string; mediaType?: string }[];
}

/** Any card a reply can carry: the shared ones, and the files card. */
export type AnyCard = Card | FilesCard;

const OWN_FILE = /^\/api\/code-files\/[^?#\s]+$/;

/** A files card, with only the files that point at this app's own code-file route. */
export function toFilesCard(v: unknown): FilesCard | null {
  if (!v || typeof v !== "object" || (v as { type?: unknown }).type !== "files") return null;
  const list = (v as { files?: unknown }).files;
  if (!Array.isArray(list)) return null;
  const files = list.flatMap((f) => {
    if (!f || typeof f !== "object") return [];
    const { name, url, mediaType } = f as Record<string, unknown>;
    if (typeof url !== "string" || !OWN_FILE.test(url)) return [];
    const fallback = decodeURIComponent(url.split("/").pop() ?? "file");
    return [
      {
        name: typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : fallback,
        url,
        ...(typeof mediaType === "string" ? { mediaType } : {}),
      },
    ];
  });
  return files.length ? { type: "files", files: files.slice(0, 12) } : null;
}

export const isFilesCard = (c: { type: string }): c is FilesCard => c.type === "files";

/** Shown inline (a picture), or offered as a download. */
export const isImage = (f: { name: string; mediaType?: string }) =>
  f.mediaType
    ? /^image\/(png|jpe?g|gif|webp)$/.test(f.mediaType)
    : /\.(png|jpe?g|gif|webp)$/i.test(f.name);

/** "CSV", "PDF", "PNG": the kind of file, in a word. */
export const kindOf = (f: { name: string; mediaType?: string }) =>
  (
    /\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1] ??
    f.mediaType?.split("/").pop() ??
    "file"
  ).toUpperCase();
