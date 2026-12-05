/**
 * What must never be remembered. Secrets are blocked always; special categories (health,
 * religion, politics, sexuality, ethnicity) only when the person didn't explicitly ask us to
 * remember them. A cheap pattern check on top of the model's own instructions.
 */
const SECRETS: RegExp[] = [
  /\b(?:\d[ -]?){13,19}\b/, // card-like numbers
  /\b\d{3}-\d{2}-\d{4}\b/, // US SSN
  /\b\d{4}\s?\d{4}\s?\d{4}\b/, // 12-digit national ids
  /\b(password|passcode|pin|cvv|otp|secret key|api key|private key|seed phrase)\b\s*(is|:|=)/i,
  /\b(sk|pk|rk|ghp|xox[bp])[-_][A-Za-z0-9_-]{16,}/, // API keys
  /\b(account|iban|routing|passport|licen[cs]e)\s*(number|no\.?|#)\s*(is|:)?\s*[A-Z0-9-]{6,}/i,
  /\b0x[a-fA-F0-9]{40,}\b/, // wallet addresses and keys
];

const SPECIAL =
  /\b(diagnos\w*|medicat\w*|illness|disease|cancer|diabet\w*|depress\w*|anxiety|pregnan\w*|therapy|disabilit\w*|religio\w*|church|mosque|temple|muslim|christian|hindu|jewish|buddhist|atheis\w*|politic\w*|democrat\w*|republican\w*|liberal|conservative|votes?|gay|lesbian|bisexual|transgender|sexual\w*|ethnic\w*|racial|race)\b/i;

export type Screened = { ok: true } | { ok: false; reason: "secret" | "special_category" };

export function screenMemory(content: string, explicit: boolean): Screened {
  if (SECRETS.some((r) => r.test(content))) return { ok: false, reason: "secret" };
  if (!explicit && SPECIAL.test(content)) return { ok: false, reason: "special_category" };
  return { ok: true };
}
