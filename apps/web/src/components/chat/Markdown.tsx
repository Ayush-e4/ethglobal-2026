import { memo, type ReactNode } from "react";
import { type Block, parseBlocks, partialSafe } from "@/lib/markdown";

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
 * fenced code, **bold** and `code`. Built as React elements (never raw HTML), so model text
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
        <pre className="overflow-x-auto rounded-xl bg-side px-4 py-3 font-mono text-[13px] leading-relaxed">
          <code>{block.text}</code>
          {end}
        </pre>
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

/** **bold** and `code` inside a line. */
export function inline(text: string): ReactNode[] {
  return withIds(text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g), "p").map(({ id, value: part }) => {
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={id}>{part.slice(2, -2)}</strong>;
    }
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={id} className="rounded bg-side px-1 font-mono text-[13px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}
