import { readFileSync } from "node:fs";
import { ListingRecordSchema } from "@app/records";
import { checkForm, parseUsdc } from "@app/shared";
import { describe, expect, it } from "vitest";
import { BROWSE, BROWSE_FORM, loadBrowseConfig, MIN_SHOT_MINUTES } from "./config";

const root = `${import.meta.dirname}/../../../..`;
const KEY = `0x${"11".repeat(32)}`;

describe("Browse's settings", () => {
  it("defaults to the cheap DOM driver, with the caps from the brief", () => {
    const c = loadBrowseConfig({
      BROWSE_PRIVATE_KEY: KEY,
      BROWSE_ACCOUNT_ID: "0.0.1",
      MANDATE_REGISTRY_ID: "0.0.2",
    });
    expect(c.driver).toBe("dom");
    expect(c.limits).toMatchObject({ maxSteps: 25, maxSeconds: 300 });
    expect(c.port).toBe(8807);
  });

  it("keeps screenshots at least until the review window is over, whatever is set", () => {
    const env = {
      BROWSE_PRIVATE_KEY: KEY,
      BROWSE_ACCOUNT_ID: "0.0.1",
      MANDATE_REGISTRY_ID: "0.0.2",
    };
    const c = loadBrowseConfig({ ...env, BROWSER_SHOT_MINUTES: "5" });
    expect(c.shotMinutes).toBe(MIN_SHOT_MINUTES);
    expect(MIN_SHOT_MINUTES * 60).toBeGreaterThanOrEqual(
      c.terms.deliverWithinSeconds + c.terms.reviewSeconds,
    );
    expect(loadBrowseConfig(env).shotMinutes).toBe(60);
    expect(loadBrowseConfig({ ...env, BROWSER_SHOT_MINUTES: "240" }).shotMinutes).toBe(240);
  });

  it("takes the computer driver from BROWSER_DRIVER, and refuses a driver it doesn't know", () => {
    const env = {
      BROWSE_PRIVATE_KEY: KEY,
      BROWSE_ACCOUNT_ID: "0.0.1",
      MANDATE_REGISTRY_ID: "0.0.2",
    };
    expect(loadBrowseConfig({ ...env, BROWSER_DRIVER: "computer" }).driver).toBe("computer");
    expect(() => loadBrowseConfig({ ...env, BROWSER_DRIVER: "gpt" })).toThrow();
  });

  it("publishes a form a buyer (or Claude) can fill: goal and start address required", () => {
    expect(BROWSE_FORM.required).toEqual(["goal", "startUrl"]);
    expect(Object.keys(BROWSE_FORM.properties)).toContain("allowSubmit");
    expect(BROWSE.skill).toBe("browse");
  });

  it("is a valid listing, and its examples fill the form for the market's sample job", () => {
    const listing = {
      agent: `0x${"ab".repeat(20)}`,
      name: BROWSE.name,
      skill: BROWSE.skill,
      title: BROWSE.title,
      description: BROWSE.description,
      endpoint: "https://example.com/a/browse",
      hederaAccount: "0.0.1234",
      feeUnits: parseUsdc(BROWSE.feeUsd.replace("$", "")).toString(),
      form: BROWSE_FORM,
      service: BROWSE.service,
      issuedAt: 1,
    };
    expect(ListingRecordSchema.safeParse(listing).success).toBe(true);
    // The review fills each required field from its first example: those must pass the form's own check.
    const sample = Object.fromEntries(
      BROWSE_FORM.required.map((k) => [k, BROWSE_FORM.properties[k]?.examples?.[0]]),
    );
    expect(checkForm(BROWSE_FORM, sample).ok).toBe(true);
  });

  it("installs the Chromium that matches the pinned Playwright, and runs the agent", () => {
    const pkg = JSON.parse(readFileSync(`${root}/apps/agents/package.json`, "utf8"));
    const docker = readFileSync(`${root}/deploy/Dockerfile.backend`, "utf8");
    expect(docker).toContain(`ARG PLAYWRIGHT_VERSION=${pkg.dependencies["playwright-core"]}`);
    expect(pkg.dependencies["playwright-core"]).toMatch(/^\d+\.\d+\.\d+$/); // pinned, no range
    expect(readFileSync(`${root}/deploy/start-backend.sh`, "utf8")).toContain(
      "src/browser/main.ts",
    );
    expect(readFileSync(`${root}/apps/web/next.config.ts`, "utf8")).toContain(
      `browse: ${BROWSE.port}`,
    );
  });
});
