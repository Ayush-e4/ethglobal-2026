import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Secrets at rest for connected MCP servers (an auth header value): AES-256-GCM with a key
 * derived from MCP_SECRET_KEY (any long random string, e.g. `openssl rand -base64 32`). Each
 * ciphertext is bound to its owner and its row (the AAD), so it can't be moved to another one.
 * Without the key, tokens can't be saved (servers without one still work). Never logged.
 */

const VERSION = "v1";

/** The 32-byte key from the env value, or null when it isn't set (or is too short to trust). */
export function secretKey(raw: string | undefined = process.env.MCP_SECRET_KEY): Buffer | null {
  if (!raw || raw.trim().length < 32) return null;
  return Buffer.from(hkdfSync("sha256", raw.trim(), "shikigami", "mcp-secret/v1", 32));
}

const aad = (userId: string, rowId: string) => Buffer.from(`mcp:${userId}:${rowId}`);

/** "v1:<iv>:<ciphertext+tag>", base64url. */
export function sealSecret(key: Buffer, plain: string, userId: string, rowId: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(aad(userId, rowId));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final(), c.getAuthTag()]);
  return `${VERSION}:${iv.toString("base64url")}:${body.toString("base64url")}`;
}

/** The secret, or null if it can't be opened (wrong key, another row's, tampered with). */
export function openSecret(
  key: Buffer | null,
  sealed: string | null,
  userId: string,
  rowId: string,
): string | null {
  if (!key || !sealed) return null;
  const [v, ivB64, bodyB64] = sealed.split(":");
  if (v !== VERSION || !ivB64 || !bodyB64) return null;
  try {
    const body = Buffer.from(bodyB64, "base64url");
    if (body.length < 17) return null;
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
    d.setAAD(aad(userId, rowId));
    d.setAuthTag(body.subarray(body.length - 16));
    return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString(
      "utf8",
    );
  } catch {
    return null;
  }
}
