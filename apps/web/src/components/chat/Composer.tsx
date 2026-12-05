"use client";

import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Attachment, FILE_ACCEPT, sizeLine, toAttachment } from "@/lib/files";
import { type Photo, toPhoto } from "@/lib/photos";
import { CloseIcon, FileIcon, ImageIcon, SendIcon, StopIcon } from "../icons";

const MAX_HEIGHT = 200; // about 8 lines, then it scrolls
const fine = () => !window.matchMedia("(pointer: coarse)").matches; // no on-screen keyboard to pop up

/**
 * The message box. It grows with what you type. On a keyboard, Enter sends and Shift+Enter adds
 * a line; on a phone, Enter adds a line and the button sends (as in messaging apps). Up to three
 * photos go with a message, shrunk on the device first, and so can one PDF or text file.
 *
 * It never locks while a reply is written: what you send then waits its turn. With `onStop`, an
 * empty box's button stops the reply instead (Esc does too), and focus stays in the box after.
 */
export function Composer({
  onSend,
  disabled,
  placeholder = "Ask anything",
  toolbar,
  onStop,
  stopping,
  onTyping,
}: {
  onSend: (text: string, photos: Photo[], files: Attachment[]) => void;
  disabled?: boolean;
  placeholder?: string;
  toolbar?: ReactNode;
  onStop?: () => void; // a reply is running and can be stopped
  stopping?: boolean;
  onTyping?: (typing: boolean) => void; // there's something in the box (suggestions step aside)
}) {
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const docPicker = useRef<HTMLInputElement>(null);
  const addFile = async (list: FileList | null) => {
    setPhotoError(null);
    const file = list?.[0];
    if (file)
      try {
        setAttachment(await toAttachment(file));
      } catch (err) {
        setPhotoError(err instanceof Error ? err.message : "Couldn't read that file.");
      }
    if (docPicker.current) docPicker.current.value = "";
  };
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const addPhotos = async (files: FileList | null) => {
    setPhotoError(null);
    try {
      const picked = await Promise.all([...(files ?? [])].slice(0, 3 - photos.length).map(toPhoto));
      setPhotos((p) => [...p, ...picked].slice(0, 3));
    } catch {
      setPhotoError("Couldn't read that photo. Try another.");
    }
    if (picker.current) picker.current.value = "";
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the text changes
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  const empty = !text.trim() && photos.length === 0 && !attachment;
  const typing = useRef(onTyping);
  typing.current = onTyping;
  useEffect(() => typing.current?.(!empty), [empty]);
  const stopMode = !!onStop && empty;
  const submit = useRef<HTMLButtonElement>(null);
  // The reply ended while Stop had focus: the button goes quiet, so focus moves to the box.
  useEffect(() => {
    if (!stopMode && document.activeElement === submit.current && fine()) area.current?.focus();
  }, [stopMode]);

  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (stopMode) {
      onStop?.();
      if (fine()) area.current?.focus(); // the button turns back into Send: back to the box
      return;
    }
    if (empty || disabled) return;
    onSend(text.trim(), photos, attachment ? [attachment] : []);
    setText("");
    setPhotos([]);
    setAttachment(null);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (e.key === "Escape" && onStop) {
      e.preventDefault();
      onStop();
    }
    if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!empty) send(e);
    }
  };
  return (
    <form
      onSubmit={send}
      aria-label="Message Shikigami"
      className="flex flex-col rounded-[24px] border-2 border-ink bg-white transition-[border-color,box-shadow] focus-within:border-violet focus-within:shadow-[0_0_0_4px_var(--color-lavender)]"
    >
      {photos.length > 0 && (
        <div className="flex gap-2 px-3 pt-3">
          {photos.map((p, i) => (
            <span key={p.thumb.slice(-24)} className="relative">
              {/* biome-ignore lint/performance/noImgElement: a local data URL preview */}
              <img
                src={p.thumb}
                alt={`Attachment ${i + 1}`}
                className="size-16 rounded-[14px] bg-side object-cover"
              />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => setPhotos((all) => all.filter((x) => x !== p))}
                className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-white"
              >
                <CloseIcon size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {attachment && (
        <div className="flex px-3 pt-3">
          <span className="flex min-w-0 items-center gap-2 rounded-[14px] bg-sky py-1 pr-1 pl-3 text-sm text-sky-ink">
            <FileIcon size={16} className="flex-none" />
            <span className="truncate">{attachment.file.name}</span>
            <span className="flex-none text-xs">{sizeLine(attachment.size)}</span>
            <button
              type="button"
              aria-label="Remove the file"
              onClick={() => setAttachment(null)}
              className="flex size-9 flex-none items-center justify-center rounded-full text-ink-3 hover:bg-white max-md:size-11"
            >
              <CloseIcon size={14} />
            </button>
          </span>
        </div>
      )}
      <label htmlFor="msg" className="sr-only">
        Message
      </label>
      <textarea
        id="msg"
        ref={area}
        rows={1}
        value={text}
        maxLength={4000}
        enterKeyHint="send"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
        placeholder={placeholder}
        className="block max-h-[200px] min-h-12 w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-base leading-6 outline-none placeholder:text-muted focus-visible:outline-none"
      />
      <div className="flex items-center gap-2 px-2.5 pt-1 pb-2.5">
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => void addPhotos(e.target.files)}
        />
        <button
          type="button"
          aria-label="Add a photo"
          title="Add a photo"
          disabled={disabled || photos.length >= 3}
          onClick={() => picker.current?.click()}
          className="flex size-9 max-md:size-11 flex-none items-center justify-center rounded-[14px] text-ink-3 hover:bg-lavender hover:text-lavender-ink disabled:opacity-35"
        >
          <ImageIcon size={20} />
        </button>
        <input
          ref={docPicker}
          type="file"
          accept={FILE_ACCEPT}
          hidden
          onChange={(e) => void addFile(e.target.files)}
        />
        <button
          type="button"
          aria-label="Add a PDF or text file"
          title="Add a PDF or text file (up to 4 MB)"
          disabled={disabled || !!attachment}
          onClick={() => docPicker.current?.click()}
          className="flex size-9 max-md:size-11 flex-none items-center justify-center rounded-[14px] text-ink-3 hover:bg-lavender hover:text-lavender-ink disabled:opacity-35"
        >
          <FileIcon size={20} />
        </button>
        {photoError && <span className="text-xs text-bad">{photoError}</span>}
        {toolbar}
        <span className="flex-1" />
        <button
          ref={submit}
          type="submit"
          aria-label={stopMode ? (stopping ? "Stopping the reply" : "Stop the reply") : "Send"}
          title={stopMode ? "Stop (Esc)" : undefined}
          disabled={stopMode ? stopping : disabled || empty}
          className={`flex h-11 min-w-11 flex-none items-center justify-center gap-1.5 rounded-2xl text-[15px] font-bold text-white transition-[opacity,background-color] duration-200 disabled:opacity-40 ${stopMode ? "bg-ink px-3 hover:bg-ink-2" : "bg-violet px-3 hover:bg-violet-dark sm:px-5"}`}
        >
          {stopMode ? (
            <StopIcon
              size={18}
              className={stopping ? "animate-pulse motion-reduce:animate-none" : undefined}
            />
          ) : (
            <>
              <span className="max-sm:hidden">Send</span>
              <SendIcon className="sm:hidden" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
