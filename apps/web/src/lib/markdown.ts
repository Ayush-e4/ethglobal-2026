/**
 * The little Markdown the assistant writes, as blocks the chat draws itself (never raw HTML):
 * paragraphs, "-" and "1." lists, headings, fenced code. While a reply streams, `partialSafe`
 * first tidies its unfinished end so nothing flickers: an open code fence is closed, a list
 * marker with nothing after it waits, and a half-written **bold** or `code` is closed.
 */

export type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number }
  | { kind: "code"; lang: string; text: string };

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*(\d{1,4})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;

export function parseBlocks(input: string): Block[] {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let open: Block | null = null; // the paragraph or list being built
  const close = () => {
    if (open) blocks.push(open);
    open = null;
  };
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const fence = FENCE.exec(line);
    if (fence) {
      close();
      const body: string[] = [];
      while (++n < lines.length && !FENCE.test(lines[n]) && !/^\s*```\s*$/.test(lines[n]))
        body.push(lines[n]);
      blocks.push({ kind: "code", lang: fence[1], text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      close();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBER.exec(line);
    const heading = bullet || numbered ? null : HEADING.exec(line);
    const cur = open as Block | null;
    if (bullet) {
      if (cur?.kind === "ul") cur.items.push(bullet[1]);
      else {
        close();
        open = { kind: "ul", items: [bullet[1]] };
      }
    } else if (numbered) {
      if (cur?.kind === "ol") cur.items.push(numbered[2]);
      else {
        close();
        open = { kind: "ol", items: [numbered[2]], start: Number(numbered[1]) };
      }
    } else if (heading) {
      close();
      blocks.push({ kind: "h", text: heading[1] });
    } else if ((cur?.kind === "ul" || cur?.kind === "ol") && /^\s+\S/.test(line)) {
      cur.items[cur.items.length - 1] += ` ${line.trim()}`; // an item's wrapped line
    } else if (cur?.kind === "p") {
      cur.text += `\n${line}`;
    } else {
      close();
      open = { kind: "p", text: line };
    }
  }
  close();
  return blocks;
}

/** Text outside `code` spans, to count markers in. */
const outsideCode = (line: string) => line.replace(/`[^`]*`/g, "");

/**
 * A streaming reply's text, safe to draw as it stands: what a finished reply would show for the
 * part already written, with nothing that changes shape when the next characters land.
 */
export function partialSafe(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // Inside a code block: close it.
  if (lines.filter((l) => /^\s*```/.test(l)).length % 2 === 1) return `${text}\n\`\`\``;
  let last = lines[lines.length - 1] ?? "";
  // A list marker, a number, a heading's hashes or a fence's first backticks with nothing after
  // them yet: wait for the words.
  if (last.trim() && /^\s*([-*•]|\d{1,4}[.)]?|#{1,6}|`{1,2})\s*$/.test(last)) {
    lines.pop();
    return lines.join("\n");
  }
  // A marker at the very end that opens something waits until it has words after it.
  if (last.endsWith("*") && !last.endsWith("**")) last = last.slice(0, -1);
  else if (last.endsWith("**") && countOf(outsideCode(last.slice(0, -2)), "**") % 2 === 0)
    last = last.slice(0, -2);
  else if (last.endsWith("`") && countOf(last.slice(0, -1), "`") % 2 === 0)
    last = last.slice(0, -1);
  // One still open: closed for now (the next characters keep it the same shape).
  if (countOf(last, "`") % 2 === 1) last += "`";
  else if (countOf(outsideCode(last), "**") % 2 === 1) last += "**";
  lines[lines.length - 1] = last;
  return lines.join("\n");
}

const countOf = (s: string, mark: string) => s.split(mark).length - 1;

/**
 * The line to show for the model's thinking: its latest **heading** (each summary starts with
 * one), or, before there is one, its latest line. Markdown markers are left out.
 */
export function thinkingHeadline(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const plain = (s: string) => s.replace(/\*\*/g, "").replace(/`/g, "").trim();
  for (let n = lines.length - 1; n >= 0; n--) {
    if (/^\*\*[^*]/.test(lines[n])) return plain(lines[n]); // a heading, maybe still being written
  }
  const last = plain(lines[lines.length - 1] ?? "");
  return last.length > 90 ? `${last.slice(0, 89).trimEnd()}…` : last;
}
