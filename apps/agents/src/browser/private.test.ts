import { describe, expect, it } from "vitest";
import { auth, ESCROW, ok, privateJob, setup } from "./app-kit";

describe("Browse: what it saw is the buyer's alone", () => {
  const setupPrivate = () => {
    const t = setup();
    privateJob(t, { status: "delivered", deliveredTx: "0xtx", confirmation: "Quiet Fog, £12.50" });
    t.logs.create(ESCROW).add({ type: "step", label: "Click" }, Buffer.from("jpeg"));
    t.results.set(ESCROW, ok);
    return t;
  };
  const paths = ["/steps", "/steps/1/shot", "/result"];

  it("refuses the steps, screenshots and result without the token, or with a wrong one", async () => {
    const t = setupPrivate();
    for (const p of paths) {
      const none = await t.app.request(`/jobs/${ESCROW}${p}`);
      expect(none.status).toBe(401);
      const text = await none.text();
      expect(text).not.toContain("Quiet Fog");
      expect(JSON.parse(text)).toMatchObject({ status: "delivered", deliveredTx: "0xtx" });
      const wrong = await t.app.request(`/jobs/${ESCROW}${p}`, {
        headers: { authorization: `Bearer ${"0".repeat(64)}` },
      });
      expect(wrong.status).toBe(401);
      expect(
        (await t.app.request(`/jobs/${ESCROW}${p}`, { headers: { authorization: "Bearer x" } }))
          .status,
      ).toBe(401);
      expect((await t.app.request(`/jobs/${ESCROW}${p}`, { headers: auth })).status).toBe(200);
    }
  });

  it("gives a job without a token (an old one) no private reads, not even to a guess", async () => {
    const t = setup();
    t.jobs.set(ESCROW, { escrowId: ESCROW, status: "delivered" } as never);
    t.results.set(ESCROW, ok);
    for (const p of paths)
      expect((await t.app.request(`/jobs/${ESCROW}${p}`, { headers: auth })).status).toBe(401);
  });

  it("shows a stranger only the status on the job page, and the owner all of it", async () => {
    const t = setupPrivate();
    const pub = (await (await t.app.request(`/jobs/${ESCROW}`)).json()) as Record<string, unknown>;
    expect(pub).toEqual({ escrowId: ESCROW, status: "delivered", deliveredTx: "0xtx" });
    const own = (await (
      await t.app.request(`/jobs/${ESCROW}`, { headers: auth })
    ).json()) as Record<string, unknown>;
    expect(own.confirmation).toBe("Quiet Fog, £12.50");
    expect(own.readTokenHash).toBeUndefined();
  });
});
