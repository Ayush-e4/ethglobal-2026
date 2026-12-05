import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { guard, TokenBuckets } from "./guard";
import { JsonStore } from "./store";

describe("token buckets", () => {
  it("lets a burst through, then refills over time, per client", () => {
    const b = new TokenBuckets(3, 1);
    expect([1, 2, 3, 4].map(() => b.take("a", 0))).toEqual([true, true, true, false]);
    expect(b.take("b", 0)).toBe(true);
    expect(b.take("a", 1500)).toBe(true); // 1.5 s later: one token back
    expect(b.take("a", 1500)).toBe(false);
  });

  it("forgets the least recently seen clients beyond its bound", () => {
    const b = new TokenBuckets(1, 0.001, 2);
    b.take("a", 0);
    b.take("b", 0);
    b.take("c", 0); // evicts a
    expect(b.take("a", 1)).toBe(true); // a fresh bucket again
    expect(b.take("c", 1)).toBe(false);
  });
});

describe("guard", () => {
  const make = () => {
    const app = new Hono();
    guard(app, { trustedHops: 1 });
    app.get("/quote", (c) => c.json({ ok: true }));
    app.post("/a2a", async (c) => c.json({ n: (await c.req.text()).length }));
    return app;
  };
  const ip = (n: string) => ({ "x-forwarded-for": n });

  it("answers 429 once a client's bucket is empty, only for that client", async () => {
    const app = make();
    let last = 0;
    for (let i = 0; i < 70; i++)
      last = (await app.request("/quote", { headers: ip("1.1.1.1") })).status;
    expect(last).toBe(429);
    expect((await app.request("/quote", { headers: ip("2.2.2.2") })).status).toBe(200);
  });

  it("can't be dodged by writing extra addresses on the left of X-Forwarded-For", async () => {
    const app = make();
    let last = 0;
    for (let i = 0; i < 70; i++)
      last = (await app.request("/quote", { headers: ip(`${i}.0.0.1, 1.1.1.1`) })).status;
    expect(last).toBe(429);
  });

  it("doesn't limit calls made inside the process (the A2A endpoint asking /quote)", async () => {
    const app = make();
    let last = 0;
    for (let i = 0; i < 100; i++) last = (await app.request("/quote")).status;
    expect(last).toBe(200);
  });

  it("refuses a body over the limit with 413", async () => {
    const app = make();
    const small = await app.request("/a2a", {
      method: "POST",
      body: "x".repeat(1000),
      headers: ip("3.3.3.3"),
    });
    expect(small.status).toBe(200);
    const big = await app.request("/a2a", {
      method: "POST",
      body: "x".repeat(40_000),
      headers: ip("3.3.3.3"),
    });
    expect(big.status).toBe(413);
  });
});

describe("JsonStore limits", () => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/store-${Date.now()}`;
  it("drops expired entries on write and keeps to its maximum, never the new entry", () => {
    const s = new JsonStore<{ gone?: boolean }>(`${dir}/a.json`, {
      expired: (v) => !!v.gone,
      max: 3,
    });
    s.set("1", { gone: true });
    s.set("2", {});
    expect(s.get("1")).toBeUndefined();
    s.set("3", {});
    s.set("4", {});
    s.set("5", {});
    expect(s.all().map(([k]) => k)).toEqual(["3", "4", "5"]);
  });
});
