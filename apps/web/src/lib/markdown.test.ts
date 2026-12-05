import { describe, expect, it } from "vitest";
import { parseBlocks, partialSafe, thinkingHeadline } from "./markdown";

describe("parseBlocks", () => {
  it("reads paragraphs, lists and a lead-in line before a list", () => {
    expect(parseBlocks("Here you go:\n- one\n- two\n\nThen\nmore")).toEqual([
      { kind: "p", text: "Here you go:" },
      { kind: "ul", items: ["one", "two"] },
      { kind: "p", text: "Then\nmore" },
    ]);
  });

  it("keeps a numbered list's start, and an item's wrapped line", () => {
    expect(parseBlocks("3. three\n   still three\n4. four")).toEqual([
      { kind: "ol", items: ["three still three", "four"], start: 3 },
    ]);
  });

  it("reads fenced code as it is, and headings", () => {
    expect(parseBlocks("## Plan\n```ts\nconst a = 1;\n\nconst b = 2;\n```\nDone")).toEqual([
      { kind: "h", text: "Plan" },
      { kind: "code", lang: "ts", text: "const a = 1;\n\nconst b = 2;" },
      { kind: "p", text: "Done" },
    ]);
  });
});

describe("partialSafe (a reply mid-stream)", () => {
  it("closes an open code fence", () => {
    const blocks = parseBlocks(partialSafe("Try:\n```sh\nnpm i"));
    expect(blocks[1]).toEqual({ kind: "code", lang: "sh", text: "npm i" });
  });

  it("holds back a list marker that has no words yet", () => {
    expect(partialSafe("- one\n- ")).toBe("- one");
    expect(partialSafe("1. one\n2")).toBe("1. one");
    expect(parseBlocks(partialSafe("- one\n-"))).toEqual([{ kind: "ul", items: ["one"] }]);
  });

  it("closes half-written bold and code, and holds back a marker that opens nothing yet", () => {
    expect(partialSafe("This is **impor")).toBe("This is **impor**");
    expect(partialSafe("Run `npm")).toBe("Run `npm`");
    expect(partialSafe("This is **")).toBe("This is ");
    expect(partialSafe("This is *")).toBe("This is ");
    expect(partialSafe("**done**")).toBe("**done**");
    expect(partialSafe("**done*")).toBe("**done**");
  });

  it("leaves finished text alone", () => {
    const text = "Hello **there**.\n\n- a\n- b";
    expect(partialSafe(text)).toBe(text);
  });
});

describe("thinkingHeadline", () => {
  it("shows the latest bold heading", () => {
    expect(
      thinkingHeadline("**Reading the request**\n\nThey want…\n\n**Checking prices**\n\nI'll"),
    ).toBe("Checking prices");
  });

  it("shows a heading still being written, and the last line before any heading", () => {
    expect(thinkingHeadline("**Checking pri")).toBe("Checking pri");
    expect(thinkingHeadline("just some thought")).toBe("just some thought");
    expect(thinkingHeadline("")).toBe("");
  });
});
