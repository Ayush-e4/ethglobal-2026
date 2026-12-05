import { describe, expect, it } from "vitest";
import { hostOf, labelProblem, toggled, toLabel, urlProblem } from "./mcp";
import { parseBlock, sendMessage } from "./stream";

describe("connected tools (MCP) in settings", () => {
  it("names: lowercase letters, digits and _, up to 32", () => {
    expect(labelProblem("wiki_2")).toBeNull();
    expect(labelProblem("")).not.toBeNull();
    expect(labelProblem("Wiki")).not.toBeNull();
    expect(labelProblem("a".repeat(33))).not.toBeNull();
    expect(toLabel("My Wiki Tools!")).toBe("my_wiki_tools");
    expect(toLabel("x".repeat(40))).toHaveLength(32);
  });

  it("addresses: https only", () => {
    expect(urlProblem("https://mcp.example.com/mcp")).toBeNull();
    expect(urlProblem("http://mcp.example.com/mcp")).toBe("Use an https:// address.");
    expect(urlProblem("nope")).toBe("That isn't a web address.");
    expect(hostOf("https://mcp.example.com/mcp")).toBe("mcp.example.com");
  });

  it("switching a tool to run without asking keeps the list sorted and unique", () => {
    expect(toggled(["b"], "a", true)).toEqual(["a", "b"]);
    expect(toggled(["a", "b"], "a", true)).toEqual(["a", "b"]);
    expect(toggled(["a", "b"], "a", false)).toEqual(["b"]);
  });
});

describe("approval cards in the chat", () => {
  it("reads an mcp_approval card", () => {
    const card = {
      type: "mcp_approval",
      requestId: "mcpr_1",
      server: "wiki",
      tool: "search",
      arguments: '{"q":"cats"}',
    };
    expect(parseBlock(`data: ${JSON.stringify({ type: "card", card })}`)).toEqual({
      type: "card",
      card,
    });
  });

  it("an answer goes with the message", async () => {
    let body = "";
    const doFetch = (async (_url: string, init: RequestInit) => {
      body = String(init.body);
      return new Response(
        new Blob(['data: {"type":"turn","id":"t1","state":"queued"}\n\n']).stream(),
      );
    }) as unknown as typeof fetch;
    const answer = { requestId: "mcpr_1", approve: true };
    for await (const _ of sendMessage(
      "c1",
      { text: "Yes, run search on wiki.", clientId: "id-1", mcpApproval: answer },
      undefined,
      doFetch,
      [],
    ));
    expect(JSON.parse(body)).toMatchObject({
      text: "Yes, run search on wiki.",
      mcpApproval: answer,
    });
  });
});
