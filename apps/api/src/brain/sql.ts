/** `db.execute` returns `{rows}` on PGlite and an array on postgres-js: one way to read both. */
export function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  return ((res as { rows?: T[] } | null)?.rows ?? []) as T[];
}

/** A vector as pgvector's text form, for `${vec}::vector`. */
export const vec = (v: number[]) => `[${v.join(",")}]`;
