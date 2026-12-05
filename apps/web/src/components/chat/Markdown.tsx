import { memo, type ReactNode } from "react";
import { type Block, inlineParts, parseBlocks, partialSafe } from "@/lib/markdown";

/** Positions as stable ids: a message's blocks and parts never reorder (they only grow). */
const withIds = <T,>(items: T[], prefix: string) =>
  items.map((value, n) => ({ id: `${prefix}${n}`, value }));

/** The soft caret at the end of a reply that's still being written. */
const Caret = () => (
  <span
    aria-hidden
    className="ml-0.5 inline-block h-[1.05em] w-[3px] translate-y-[0.18em] animate-pulse rounded-full bg-teal/70 motion-reduce:animate-none"
  />
);

/**
 * The little Markdown the assistant writes (lib/markdown.ts): paragraphs, lists, headings,
 * fenced code, tables, **bold**, `code` and http(s) links. Built as React elements (never raw HTML), so model text
 * can't inject markup. While `streaming`, the unfinished end is tidied first so nothing
 * flickers, and a caret follows the last word.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming = false,
  className = "text-[15px] leading-relaxed",
}: {
  text: string;
  streaming?: boolean;
  className?: string;
}) {
  const blocks = parseBlocks(streaming ? partialSafe(text) : text.trim());
  const last = blocks.length - 1;
  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {withIds(blocks, "b").map(({ id, value }, n) => (
        <BlockView key={id} id={id} block={value} caret={streaming && n === last} />
      ))}
      {streaming && blocks.length === 0 && (
        <p>
          <Caret />
        </p>
      )}
    </div>
  );
});

function BlockView({ id, block, caret }: { id: string; block: Block; caret: boolean }) {
  const end = caret ? <Caret /> : null;
  switch (block.kind) {
    case "p":
      return (
        <p className="whitespace-pre-wrap">
          {inline(block.text)}
          {end}
        </p>
      );
    case "h":
      return (
        <p className="font-semibold text-ink">
          {inline(block.text)}
          {end}
        </p>
      );
    case "code":
      return (
        <pre className="overflow-x-auto rounded-[18px] bg-side px-4 py-3 font-mono text-[13px] leading-relaxed">
          <code>{block.text}</code>
          {end}
        </pre>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-[18px] border-2 border-side">
          <table className="w-full border-collapse text-[14px] tabular-nums">
            <thead className="bg-side">
              <tr>
                {withIds(block.head, `${id}h`).map(({ id: k, value }, c) => (
                  <th
                    key={k}
                    className="px-3 py-2 font-semibold"
                    style={{ textAlign: block.align[c] ?? "left" }}
                  >
                    {inline(value)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {withIds(block.rows, `${id}r`).map(({ id: r, value: row }) => (
                <tr key={r} className="border-t border-line">
                  {withIds(row, `${r}c`).map(({ id: k, value }, c) => (
                    <td
                      key={k}
                      className="px-3 py-1.5"
                      style={{ textAlign: block.align[c] ?? "left" }}
                    >
                      {inline(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {end}
        </div>
      );
    case "ul":
    case "ol": {
      const List = block.kind;
      const items = withIds(block.items, `${id}i`);
      return (
        <List
          start={block.kind === "ol" && block.start !== 1 ? block.start : undefined}
          className={`flex flex-col gap-1 pl-5 ${block.kind === "ol" ? "list-decimal" : "list-disc"}`}
        >
          {items.map((item, n) => (
            <li key={item.id}>
              {inline(item.value)}
              {n === items.length - 1 && end}
            </li>
          ))}
        </List>
      );
    }
  }
}

/** **bold**, `code` and links inside a line (lib/markdown.ts). Never raw HTML. */
export function inline(text: string): ReactNode[] {
  return withIds(inlineParts(text), "p").map(({ id, value: part }) => {
    switch (part.kind) {
      case "link":
        return (
          <a
            key={id}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="font-semibold text-violet underline decoration-violet/30 underline-offset-2 hover:decoration-violet"
          >
            {part.text}
          </a>
        );
      case "bold":
        return <strong key={id}>{inline(part.text)}</strong>;
      case "code":
        return (
          <code key={id} className="rounded-md bg-side px-1 font-mono text-[13px]">
            {part.text}
          </code>
        );
      default:
        return part.text;
    }
  });
}
