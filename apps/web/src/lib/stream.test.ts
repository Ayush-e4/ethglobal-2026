import { describe, expect, it } from "vitest";
import { parseBlock, parseFrame, readEvents, readFrames, sendMessage } from "./stream";

function bodyOf(chunks: string[]) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

async function all(chunks: string[]) {
  const out = [];
  for await (const e of readEvents(bodyOf(chunks))) out.push(e);
  return out;
}

describe("readEvents", () => {
  it("yields events even when blocks are split across chunks", async () => {
    const events = await all([
      'event: text\ndata: {"type":"te',
      'xt","delta":"Hel"}\n\nevent: text\ndata: {"type":"text","delta":"lo"}\n',
      '\nevent: done\ndata: {"type":"done","messageId":"m1"}\n\n',
    ]);
    expect(events).toEqual([
      { type: "text", delta: "Hel" },
      { type: "text", delta: "lo" },
      { type: "done", messageId: "m1" },
    ]);
  });

  it("handles CRLF line endings and a last block without a trailing blank line", async () => {
    expect(
      await all([
        'data: {"type":"status","label":"Thinking"}\r\n\r\ndata: {"type":"done","messageId":"x"}',
      ]),
    ).toEqual([
      { type: "status", label: "Thinking" },
      { type: "done", messageId: "x" },
    ]);
  });
});

describe("parseBlock", () => {
  it("skips comments, junk and unknown event types", () => {
    expect(parseBlock(": keep-alive")).toBeNull();
    expect(parseBlock("data: not json")).toBeNull();
    expect(parseBlock('data: {"type":"launch-missiles"}')).toBeNull();
  });

  it("parses a card event", () => {
    const card = {
      type: "options",
      question: "Q?",
      options: [
        { label: "A", reply: "a" },
        { label: "B", reply: "b" },
      ],
    };
    expect(parseBlock(`data: ${JSON.stringify({ type: "card", card })}`)).toEqual({
      type: "card",
      card,
    });
  });
});

describe("the brain's events", () => {
  it("reads memory and run events", () => {
    expect(
      parseBlock('data: {"type":"memory","op":"add","id":"m1","content":"Likes tea"}'),
    ).toEqual({ type: "memory", op: "add", id: "m1", content: "Likes tea" });
    expect(
      parseBlock('data: {"type":"run","id":"r1","title":"Research","status":"running"}'),
    ).toEqual({
      type: "run",
      id: "r1",
      title: "Research",
      status: "running",
    });
  });

  it("skips malformed ones", () => {
    expect(parseBlock('data: {"type":"memory","op":"zap","id":"m1","content":"x"}')).toBeNull();
    expect(parseBlock('data: {"type":"run","id":"r1","status":"weird"}')).toBeNull();
  });
});

describe("frames with ids (resume)", () => {
  it("reads each message's seq from its id line", async () => {
    const frames = [];
    for await (const f of readFrames(
      bodyOf([
        'id: 1\ndata: {"type":"turn","id":"t1","state":"running"}\n\n',
        'id: 2\ndata: {"type":"thinking","delta":"**Plan**"}\n\nid: 3\nda',
        'ta: {"type":"text","delta":"Hi"}\n\n: ping\n\n',
      ]),
    ))
      frames.push(f);
    expect(frames).toEqual([
      { seq: 1, event: { type: "turn", id: "t1", state: "running" } },
      { seq: 2, event: { type: "thinking", delta: "**Plan**" } },
      { seq: 3, event: { type: "text", delta: "Hi" } },
    ]);
  });

  it("has no seq without an id, or with a bad one", () => {
    expect(parseFrame('data: {"type":"text","delta":"a"}')?.seq).toBeNull();
    expect(parseFrame('id: x\ndata: {"type":"text","delta":"a"}')?.seq).toBeNull();
    expect(parseFrame("id: 4")).toBeNull(); // an id alone is no event
  });

  it("joins a CRLF split across chunks without inventing a blank line", async () => {
    const out = await all(['data: {"type":"text","delta":"a"}\r', '\ndata: {"type":"x"}\r\n\r\n']);
    expect(out).toEqual([]); // one block, two data lines: not valid JSON together, skipped
    expect(
      await all(['id: 7\r\ndata: {"type":"text","delta":"a"}\r', "\n\r\n"]).then((e) => e.length),
    ).toBe(1);
  });

  it("reads the new events: status detail and suggestions", () => {
    expect(
      parseBlock('data: {"type":"status","label":"Searching the web","detail":"LINK"}'),
    ).toEqual({ type: "status", label: "Searching the web", detail: "LINK" });
    expect(parseBlock('data: {"type":"suggestions","items":["More","Less"]}')).toEqual({
      type: "suggestions",
      items: ["More", "Less"],
    });
  });
});

describe("sendMessage", () => {
  const ok = () =>
    new Response(
      bodyOf(['id: 1\ndata: {"type":"turn","id":"t9","state":"queued","position":1}\n\n']),
      {
        status: 200,
      },
    );

  it("tries a POST that never got an answer again, with the same clientId", async () => {
    const bodies: string[] = [];
    let calls = 0;
    const doFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      if (++calls === 1) throw new TypeError("Failed to fetch");
      return ok();
    }) as unknown as typeof fetch;
    const frames = [];
    for await (const f of sendMessage(
      "c1",
      { text: "hi", clientId: "id-1" },
      undefined,
      doFetch,
      [0],
    ))
      frames.push(f);
    expect(calls).toBe(2);
    expect(bodies.map((b) => JSON.parse(b).clientId)).toEqual(["id-1", "id-1"]);
    expect(frames[0]).toEqual({
      seq: 1,
      event: { type: "turn", id: "t9", state: "queued", position: 1 },
    });
  });

  it("says why when it's refused, without trying again", async () => {
    let calls = 0;
    const doFetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: "too_many" }), { status: 429 });
    }) as unknown as typeof fetch;
    const run = async () => {
      for await (const _ of sendMessage(
        "c1",
        { text: "hi", clientId: "x" },
        undefined,
        doFetch,
        [0],
      ));
    };
    await expect(run()).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(1);
  });
});

describe("the code interpreter's files card (not in the shared schema yet)", () => {
  it("reads it, keeping only files on this app's own route", () => {
    const card = {
      type: "files",
      files: [
        { name: "chart.png", url: "/api/code-files/c1/chart.png", mediaType: "image/png" },
        { name: "evil", url: "https://example.com/x.png" },
        { url: "/api/code-files/c1/data%20set.csv" },
      ],
    };
    expect(parseBlock(`data: ${JSON.stringify({ type: "card", card })}`)).toEqual({
      type: "card",
      card: {
        type: "files",
        files: [
          { name: "chart.png", url: "/api/code-files/c1/chart.png", mediaType: "image/png" },
          { name: "data set.csv", url: "/api/code-files/c1/data%20set.csv" },
        ],
      },
    });
  });

  it("skips one with no usable file", () => {
    const card = { type: "files", files: [{ name: "x", url: "javascript:alert(1)" }] };
    expect(parseBlock(`data: ${JSON.stringify({ type: "card", card })}`)).toBeNull();
  });
});
