/**
 * The page, as the model and the guardrails see it. This runs inside the page (a string, so the
 * agent needs no DOM types): it numbers the elements a person could use (data-sk-ref="e1"…),
 * says which of them send something or hold a secret, and reads the visible text. Passwords and
 * card values are never read out. All of it is untrusted page data.
 */
export const SNAPSHOT_JS = `(() => {
  const MAX = 120;
  document.querySelectorAll("[data-sk-ref]").forEach((n) => n.removeAttribute("data-sk-ref"));
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const clean = (t) => (t || "").replace(/\\s+/g, " ").trim();
  const sel = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=switch],[contenteditable=true],[onclick]';
  const SECRET = /(pass(word|wd)?|card.?(number|no)|cc-?num|cvv|cvc|security.?code|one.?time|otp|pin)\\b/i;
  const nameOf = (el) => {
    const id = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    const wrap = el.closest("label");
    return clean(
      el.getAttribute("aria-label") ||
      (id && id.textContent) || (wrap && wrap.textContent) ||
      (el.tagName === "INPUT" && ["submit","button"].includes(el.type) ? el.value : "") ||
      el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || el.name || ""
    ).slice(0, 80);
  };
  const out = [];
  let hasPassword = false, hasCardField = false;
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (!vis(el)) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (tag === "input" && type === "hidden") continue;
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    const label = nameOf(el);
    const isPw = type === "password";
    const isCard = ac.startsWith("cc-") || /card.?(number|no)|cvv|cvc|cc-?num/i.test((el.name || "") + " " + (el.id || ""));
    const secret = isPw || isCard || ac === "one-time-code" || (tag === "input" && SECRET.test((el.name || "") + " " + (el.id || "")));
    if (isPw) hasPassword = true;
    if (isCard) hasCardField = true;
    if (out.length >= MAX) continue;
    n += 1;
    const ref = "e" + n;
    el.setAttribute("data-sk-ref", ref);
    const r = el.getBoundingClientRect();
    const form = el.form || el.closest("form");
    const isSubmit = (tag === "button" && (!type || type === "submit")) || (tag === "input" && type === "submit");
    const method = form ? (form.getAttribute("method") || "get").toLowerCase() : "get";
    const item = {
      ref, tag, role: el.getAttribute("role") || (tag === "a" ? "link" : tag === "button" ? "button" : tag),
      name: label, sensitive: secret, inView: r.top < innerHeight && r.bottom > 0,
      submits: !!(form && isSubmit && method !== "get"),
    };
    if (type) item.type = type;
    if (tag === "a") item.href = (el.href || "").slice(0, 160);
    if (tag === "input" && (type === "checkbox" || type === "radio")) item.checked = el.checked;
    else if ((tag === "input" || tag === "textarea") && !secret && type !== "submit" && type !== "button") item.value = (el.value || "").slice(0, 60);
    if (tag === "select") { item.options = Array.from(el.options).slice(0, 25).map((o) => clean(o.textContent).slice(0, 40)); item.value = clean((el.selectedOptions[0] || {}).textContent || ""); }
    if (el.disabled) item.disabled = true;
    out.push(item);
  }
  const captchaSel = 'iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="turnstile"],iframe[src*="captcha"],iframe[src*="arkoselabs"],.g-recaptcha,.h-captcha,.cf-turnstile,#captcha,[class*="captcha" i]';
  const hasCaptcha = !!document.querySelector(captchaSel);
  const text = clean(document.body ? document.body.innerText : "").slice(0, 3500);
  return { url: location.href, title: clean(document.title).slice(0, 120), text, hasPassword, hasCaptcha, hasCardField, elements: out };
})()`;

/** The element at a point on the page (for a click by coordinates), described the same way. */
export const ELEMENT_AT_JS = (x: number, y: number) => `(() => {
  const el = document.elementFromPoint(${Math.round(x)}, ${Math.round(y)});
  if (!el) return null;
  const hit = el.closest('a[href],button,input,select,textarea,summary,[role=button],[onclick]') || el;
  const tag = hit.tagName.toLowerCase();
  const type = (hit.getAttribute("type") || "").toLowerCase();
  const form = hit.form || hit.closest("form");
  const method = form ? (form.getAttribute("method") || "get").toLowerCase() : "get";
  const isSubmit = (tag === "button" && (!type || type === "submit")) || (tag === "input" && type === "submit");
  const name = (hit.getAttribute("aria-label") || hit.value || hit.innerText || hit.getAttribute("title") || "").replace(/\\s+/g, " ").trim().slice(0, 80);
  const ac = (hit.getAttribute("autocomplete") || "").toLowerCase();
  const sensitive = type === "password" || ac.startsWith("cc-") || ac === "one-time-code";
  return { tag, type, name, submits: !!(form && isSubmit && method !== "get"), sensitive, href: tag === "a" ? hit.href : "" };
})()`;

/** The focused element: what typing would land in. */
export const FOCUSED_JS = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
  const form = el.form || el.closest("form");
  const method = form ? (form.getAttribute("method") || "get").toLowerCase() : "get";
  const sensitive = type === "password" || ac.startsWith("cc-") || ac === "one-time-code" || /card.?(number|no)|cvv|cvc/i.test((el.name || "") + " " + (el.id || ""));
  return { tag, type, name: (el.getAttribute("aria-label") || el.name || el.id || "").slice(0, 60), sensitive, inForm: !!form, postForm: !!form && method !== "get" };
})()`;
