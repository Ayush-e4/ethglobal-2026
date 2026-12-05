import { describe, expect, it } from "vitest";
import { cleanAsk } from "./start-job";

describe("cleanAsk", () => {
  it("trims, folds spaces and caps the length", () => {
    expect(cleanAsk("  a   brief\non UNI ")).toBe("a brief on UNI");
    expect(cleanAsk("x".repeat(3000))).toHaveLength(2000);
    expect(cleanAsk("   ")).toBe("");
  });
});
