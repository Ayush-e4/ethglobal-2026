import { describe, expect, it } from "vitest";
import { inlineParts, parseBlocks, partialSafe, thinkingHeadline, tidyLinks } from "./markdown";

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

describe("tables", () => {
  it("reads a header, its alignment and rows, padding short rows", () => {
    const md = "Year | Balance\n|---|---:|\n| 1 | $1,072.29 |\n| 2 |\n\nAfter";
    expect(parseBlocks(md)).toEqual([
      {
        kind: "table",
        head: ["Year", "Balance"],
        align: ["left", "right"],
        rows: [
          ["1", "$1,072.29"],
          ["2", ""],
        ],
      },
      { kind: "p", text: "After" },
    ]);
  });

  it("leaves a lone rule or a mismatched rule as text", () => {
    expect(parseBlocks("a | b\n---").map((b) => b.kind)).not.toContain("table");
    expect(parseBlocks("a | b | c\n|---|---|").map((b) => b.kind)).not.toContain("table");
  });
});

describe("links", () => {
  it("drops a code container's paths and never loads an image", () => {
    expect(tidyLinks("See ![Growth](sandbox:/mnt/data/g.png) here")).toBe("See  here");
    expect(tidyLinks("[Download](sandbox:/mnt/data/a.csv)")).toBe("Download");
    expect(tidyLinks("![a cat](https://x.test/cat.png)")).toBe("a cat");
  });

  it("reads http(s) links, bare or named, and nothing else", () => {
    expect(inlineParts("Read [the docs](https://docs.test/a) now")).toEqual([
      { kind: "text", text: "Read " },
      { kind: "link", text: "the docs", href: "https://docs.test/a" },
      { kind: "text", text: " now" },
    ]);
    expect(inlineParts("See https://hashscan.io/testnet/tx/1.")).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "hashscan.io/testnet/tx/1", href: "https://hashscan.io/testnet/tx/1" },
      { kind: "text", text: "." },
    ]);
    expect(inlineParts("[x](javascript:alert(1))")).toEqual([
      { kind: "text", text: "[x](javascript:alert(1))" },
    ]);
    expect(inlineParts("**bold** and `https://in.code`")).toEqual([
      { kind: "bold", text: "bold" },
      { kind: "text", text: " and " },
      { kind: "code", text: "https://in.code" },
    ]);
  });
});
