import { describe, expect, it } from "vitest";
import {
  aadFor,
  commit,
  decodeEnvelope,
  decodePublicKey,
  deriveFromSecret,
  deriveKeypair,
  digestOf,
  encodeEnvelope,
  encodePublicKey,
  fingerprint,
  generateKeypair,
  keypairFromSeed,
  open,
  openJson,
  openResult,
  PUBLIC_KEY_LENGTH,
  SealError,
  seal,
  sealedBook,
  sealedGet,
  sealJson,
  unb64,
} from "./index";
import { KAT_ENVELOPE, KAT_FINGERPRINT } from "./kat";

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const AAD = aadFor("quote", "0xAgent", "t-1");

describe("keys", () => {
  it("makes a 1216-byte public key, and the same one from the same seed", () => {
    const seed = new Uint8Array(96).map((_, i) => i);
    const a = keypairFromSeed(seed);
    expect(a.publicKey.length).toBe(PUBLIC_KEY_LENGTH);
    expect(keypairFromSeed(seed).publicKey).toEqual(a.publicKey);
    expect(generateKeypair().publicKey).not.toEqual(generateKeypair().publicKey);
  });

  it("derives a fixed keypair from a fixed secret (known answer)", () => {
    const secret = new Uint8Array(32).fill(7);
    const k = deriveFromSecret(secret);
    expect(deriveFromSecret(secret).keypair.publicKey).toEqual(k.keypair.publicKey);
    expect(fingerprint(k.keypair.publicKey)).toBe(KAT_FINGERPRINT);
    expect(deriveFromSecret(new Uint8Array(32).fill(8)).keypair.publicKey).not.toEqual(
      k.keypair.publicKey,
    );
    expect(k.commitKey).not.toEqual(k.keypair.secretKey.slice(0, 32));
  });

  it("rejects keys of the wrong size or alphabet", () => {
    expect(() => decodePublicKey("abc")).toThrow(SealError);
    expect(() => decodePublicKey("***")).toThrow(SealError);
    expect(() => keypairFromSeed(new Uint8Array(10))).toThrow(SealError);
    const pub = encodePublicKey(generateKeypair().publicKey);
    expect(decodePublicKey(pub).length).toBe(PUBLIC_KEY_LENGTH);
  });
});

describe("keys per context", () => {
  it("gives the same keypair for the same secret and context, and none shared between contexts", () => {
    const secret = new Uint8Array(32).fill(3);
    const a = deriveKeypair(secret, "hire-1");
    expect(deriveKeypair(secret, "hire-1").publicKey).toEqual(a.publicKey);
    expect(deriveKeypair(secret, "hire-2").publicKey).not.toEqual(a.publicKey);
    expect(deriveKeypair(new Uint8Array(32).fill(4), "hire-1").publicKey).not.toEqual(a.publicKey);
    expect(() => deriveKeypair(new Uint8Array(8), "x")).toThrow(SealError);
  });
});

describe("seal and open", () => {
  const kp = generateKeypair();

  it("round-trips text and bytes of any size", () => {
    for (const n of [0, 1, 251, 252, 255, 256, 1000, 5000]) {
      const m = "x".repeat(n);
      expect(text(open(kp.secretKey, seal(kp.publicKey, m, AAD), AAD))).toBe(m);
    }
    const bin = new Uint8Array([0, 1, 2, 255]);
    expect(open(kp.secretKey, seal(kp.publicKey, bin, AAD), AAD)).toEqual(bin);
  });

  it("is a different envelope every time, and pads lengths", () => {
    const a = seal(kp.publicKey, "hi", AAD);
    const b = seal(kp.publicKey, "hi", AAD);
    expect(a.ct).not.toBe(b.ct);
    expect(a.epk).not.toBe(b.epk);
    expect(unb64(seal(kp.publicKey, "x", AAD).ct).length).toBe(
      unb64(seal(kp.publicKey, "x".repeat(200), AAD).ct).length,
    );
  });

  it("opens nowhere else: another key, another context", () => {
    const e = seal(kp.publicKey, "secret", AAD);
    expect(() => open(generateKeypair().secretKey, e, AAD)).toThrow(SealError);
    expect(() => open(kp.secretKey, e, aadFor("quote", "0xagent", "t-2"))).toThrow(SealError);
    expect(() => open(kp.secretKey, e, aadFor("book", "0xagent", "t-1"))).toThrow(SealError);
  });

  it("detects a change to any field", () => {
    const e = seal(kp.publicKey, "secret", AAD);
    const flip = (s: string) => `${s.slice(0, 4)}${s[4] === "A" ? "B" : "A"}${s.slice(5)}`;
    for (const f of ["epk", "kemCt", "nonce", "ct"] as const)
      expect(() => open(kp.secretKey, { ...e, [f]: flip(e[f]) }, AAD), f).toThrow(SealError);
    expect(() => open(kp.secretKey, { ...e, alg: "other" as never }, AAD)).toThrow(SealError);
    expect(() => open(kp.secretKey, { ...e, v: 2 as never }, AAD)).toThrow(SealError);
    expect(() => open(kp.secretKey, { ...e, aad: "forged" }, AAD)).toThrow(SealError);
  });

  it("mixes both schemes: swapping in another ML-KEM ciphertext fails", () => {
    const e = seal(kp.publicKey, "secret", AAD);
    const other = seal(kp.publicKey, "secret", AAD);
    expect(() => open(kp.secretKey, { ...e, kemCt: other.kemCt }, AAD)).toThrow(SealError);
    expect(() => open(kp.secretKey, { ...e, epk: other.epk }, AAD)).toThrow(SealError);
  });

  it("refuses a malformed recipient key", () => {
    expect(() => seal(new Uint8Array(32), "x", AAD)).toThrow(SealError);
  });

  it("opens a stored envelope from a fixed key (known answer)", () => {
    const k = deriveFromSecret(new Uint8Array(32).fill(7)).keypair;
    const e = decodeEnvelope(KAT_ENVELOPE);
    expect(text(open(k.secretKey, e, aadFor("answer", "0xkat")))).toBe("shikigami known answer");
  });
});

describe("protocol helpers", () => {
  const kp = generateKeypair();
  const pub = encodePublicKey(kp.publicKey);

  it("round-trips JSON through the URL form of an envelope", () => {
    const aad = aadFor("answer", "0xA");
    const e = sealJson(pub, { input: { base: "LINKLINKLINK-private" } }, aad);
    const s = encodeEnvelope(e);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(openJson(kp.secretKey, decodeEnvelope(s), aad)).toEqual({
      input: { base: "LINKLINKLINK-private" },
    });
    expect(s).not.toContain("private");
  });

  it("refuses an oversized or garbled envelope string", () => {
    expect(() => decodeEnvelope("not an envelope")).toThrow(SealError);
    expect(() => decodeEnvelope("e30")).toThrow(SealError);
    expect(() => decodeEnvelope("a".repeat(70_000))).toThrow(SealError);
  });

  it("builds a lowercase, purpose-bound context", () => {
    expect(aadFor("book", "0xAB", "0xCD")).toBe("shikigami.seal.v1|book|0xab|0xcd");
  });

  it("commits so that a guess can't be checked without the key", () => {
    const k1 = new Uint8Array(32).fill(1);
    const c = commit(k1, "lookup", { base: "LINK" });
    expect(c).toBe(commit(k1, "lookup", { base: "LINK" }));
    expect(c).not.toBe(commit(new Uint8Array(32).fill(2), "lookup", { base: "LINK" }));
    expect(c).not.toBe(commit(k1, "lookup", { base: "UNI" }));
    expect(c).toMatch(/^c:[0-9a-f]{32}$/);
  });
});

describe("client helpers", () => {
  const agent = generateKeypair();
  const agentKey = encodePublicKey(agent.publicKey);
  const ADDR = "0xAbCd";

  it("a sealed GET opens at the agent, and only its reply to this request opens at the buyer", () => {
    const call = sealedGet({
      purpose: "quote",
      agent: ADDR,
      agentKey,
      task: "t-1",
      input: { topic: "a secret topic about ETH" },
    });
    expect(call.param).not.toContain("secret");
    // The agent's side: opens the request, reads where to reply, seals its answer to that.
    const asked = openJson<{ input: unknown; replyTo: string }>(
      agent.secretKey,
      decodeEnvelope(call.param),
      aadFor("quote", ADDR, "t-1"),
    );
    expect(asked.input).toEqual({ topic: "a secret topic about ETH" });
    const reply = sealJson(
      asked.replyTo,
      { offers: [1] },
      aadFor("quote-reply", ADDR, "t-1", digestOf(call.param)),
    );
    expect(call.open({ sealed: reply })).toEqual({ offers: [1] });
    // Another request's reply, a plain reply and a reply for another task are refused.
    const other = sealedGet({ purpose: "quote", agent: ADDR, agentKey, task: "t-1", input: {} });
    expect(() => other.open({ sealed: reply })).toThrow(SealError);
    expect(() => call.open({ offers: [] })).toThrow(SealError);
    expect(() =>
      openJson(agent.secretKey, decodeEnvelope(call.param), aadFor("quote", ADDR, "t-2")),
    ).toThrow(SealError);
  });

  it("a sealed book carries the guest and reply key, bound to the quote; results open with that key", () => {
    const replyKey = generateKeypair();
    const e = sealedBook({
      agent: ADDR,
      agentKey,
      quote: "0xq1",
      guest: { firstName: "A" },
      replyKey,
    });
    const got = openJson<{ input: { guest: unknown }; replyTo: string }>(
      agent.secretKey,
      e,
      aadFor("book", ADDR, "0xq1"),
    );
    expect(got.input.guest).toEqual({ firstName: "A" });
    expect(got.replyTo).toBe(encodePublicKey(replyKey.publicKey));
    expect(() => openJson(agent.secretKey, e, aadFor("book", ADDR, "0xq2"))).toThrow(SealError);
    const result = sealJson(got.replyTo, { result: "brief" }, aadFor("result", ADDR, "0xe1"));
    expect(openResult(replyKey, ADDR, "0xe1", result)).toEqual({ result: "brief" });
    expect(() => openResult(replyKey, ADDR, "0xe2", result)).toThrow(SealError);
  });
});
