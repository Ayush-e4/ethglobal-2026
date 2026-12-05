import { describe, expect, it, vi } from "vitest";
import { guardStart } from "./view-transition";

const doc = (state: string) => ({ visibilityState: state }) as unknown as Document;

describe("guardStart", () => {
  it("runs the update with no transition while the page is hidden", async () => {
    const original = vi.fn();
    const update = vi.fn();
    const t = guardStart(doc("hidden"), original)(update);
    await t.finished;
    expect(update).toHaveBeenCalledOnce();
    expect(original).not.toHaveBeenCalled();
  });

  it("runs the update when the API is missing", async () => {
    const update = vi.fn();
    await guardStart(doc("visible"), undefined)({ update }).updateCallbackDone;
    expect(update).toHaveBeenCalledOnce();
  });

  it("swallows an aborted transition's rejections", async () => {
    const abort = () => Promise.reject(new Error("Transition was aborted"));
    const real = { ready: abort(), finished: abort(), updateCallbackDone: abort() };
    const t = guardStart(doc("visible"), () => real as unknown as ViewTransition)(() => {});
    expect(t).toBe(real);
    await new Promise((r) => setTimeout(r, 0)); // no unhandled rejection fails the run
  });
});
