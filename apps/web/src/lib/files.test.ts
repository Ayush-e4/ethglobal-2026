import { describe, expect, it } from "vitest";
import { fileMediaType, fileProblem, MAX_FILE_BYTES } from "./files";
import { needsTimezone } from "./timezone";

describe("files", () => {
  it("accepts PDFs and text, refuses the rest", () => {
    expect(fileMediaType({ name: "a.pdf", type: "" })).toBe("application/pdf");
    expect(fileMediaType({ name: "notes.md", type: "" })).toBe("text/plain");
    expect(fileMediaType({ name: "a.exe", type: "application/octet-stream" })).toBeNull();
  });
  it("caps the size", () => {
    expect(fileProblem({ name: "a.pdf", type: "application/pdf", size: 1000 })).toBeNull();
    expect(
      fileProblem({ name: "a.pdf", type: "application/pdf", size: MAX_FILE_BYTES + 1 }),
    ).toMatch(/4 MB/);
    expect(fileProblem({ name: "a.txt", type: "text/plain", size: 0 })).toMatch(/empty/);
  });
});

describe("timezone", () => {
  it("updates only when missing or different", () => {
    expect(needsTimezone(null, "Asia/Kolkata")).toBe(true);
    expect(needsTimezone("Europe/Paris", "Asia/Kolkata")).toBe(true);
    expect(needsTimezone("Asia/Kolkata", "Asia/Kolkata")).toBe(false);
    expect(needsTimezone(null, null)).toBe(false);
  });
});
