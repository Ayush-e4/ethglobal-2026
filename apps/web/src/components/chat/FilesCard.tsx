"use client";

import { useState } from "react";
import { type FilesCard as Card, isImage, kindOf } from "@/lib/files-card";
import { FileIcon } from "../icons";

type File = Card["files"][number];

const EXPIRED = "This file has expired (files from code last about 20 minutes).";

/**
 * Files the assistant's code made: pictures inline (tap to open full size), anything else as a
 * download with its name and kind. They expire about 20 minutes after the code ran; an expired
 * one says so quietly instead of failing.
 */
export function FilesCard({ card }: { card: Card }) {
  return (
    <section aria-label="Files" className="flex flex-col gap-2.5">
      {card.files.map((f) =>
        isImage(f) ? <Picture key={f.url} file={f} /> : <Download key={f.url} file={f} />,
      )}
    </section>
  );
}

function Picture({ file }: { file: File }) {
  const [gone, setGone] = useState(false);
  if (gone) return <Expired name={file.name} />;
  return (
    <a
      href={file.url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${file.name}`}
      className="block self-start overflow-hidden rounded-xl border border-line bg-white"
    >
      {/* biome-ignore lint/performance/noImgElement: an owner-only, short-lived file from the API */}
      <img
        src={file.url}
        alt={file.name}
        loading="lazy"
        onError={() => setGone(true)}
        className="max-h-80 w-auto max-w-full object-contain"
      />
    </a>
  );
}

function Download({ file }: { file: File }) {
  const [state, setState] = useState<"idle" | "busy" | "gone" | "failed">("idle");
  if (state === "gone") return <Expired name={file.name} />;
  // Fetched here first, so an expired link says so instead of downloading an error page.
  const save = async () => {
    setState("busy");
    try {
      const res = await fetch(file.url, { credentials: "same-origin" });
      if (res.status === 410 || res.status === 404) return setState("gone");
      if (!res.ok) return setState("failed");
      const href = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href, download: file.name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  return (
    <button
      type="button"
      onClick={save}
      disabled={state === "busy"}
      className="press flex min-h-11 max-w-full items-center gap-3 self-start rounded-xl border border-line bg-white py-2 pr-4 pl-3 text-left text-sm hover:border-line-2 disabled:opacity-60"
    >
      <FileIcon size={18} className="flex-none text-ink-3" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{file.name}</span>
        <span className="text-xs text-muted">
          {state === "busy"
            ? "Downloading…"
            : state === "failed"
              ? "Couldn't download it. Tap to try again."
              : `${kindOf(file)} · Download`}
        </span>
      </span>
    </button>
  );
}

function Expired({ name }: { name: string }) {
  return (
    <p className="flex max-w-full items-center gap-2 self-start rounded-xl border border-dashed border-line-2 px-3 py-2 text-sm text-muted">
      <FileIcon size={16} className="flex-none" />
      <span className="min-w-0">
        <span className="font-medium text-ink-3">{name}</span> · {EXPIRED}
      </span>
    </p>
  );
}
