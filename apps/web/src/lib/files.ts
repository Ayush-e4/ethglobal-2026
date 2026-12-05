import type { ChatFile } from "./brain";

/** A file ready to send, with what the composer shows for it. */
export interface Attachment {
  file: ChatFile;
  size: number;
}

export const MAX_FILE_BYTES = 4 * 1024 * 1024; // base64 adds a third; the API caps the body too
export const FILE_ACCEPT = ".pdf,.txt,.md,.csv,.json,application/pdf,text/*";

const TEXT_EXT = /\.(txt|md|csv|json)$/i;

/** The media type to send for a file, or null when it isn't a PDF or plain text. */
export function fileMediaType(f: { name: string; type: string }): string | null {
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return "application/pdf";
  if (f.type.startsWith("text/")) return f.type;
  if (f.type === "application/json" || TEXT_EXT.test(f.name)) return "text/plain";
  return null;
}

/** Why a file can't be sent, in words; null when it can. */
export function fileProblem(f: { name: string; type: string; size: number }): string | null {
  if (!fileMediaType(f)) return "Only PDFs and text files (.txt, .md, .csv) can be sent.";
  if (f.size === 0) return "That file is empty.";
  if (f.size > MAX_FILE_BYTES) return "That file is over 4 MB. Try a smaller one.";
  return null;
}

/** "1.2 MB", "340 KB". */
export const sizeLine = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/** Reads a chosen file for sending; throws a sentence when it can't be. */
export async function toAttachment(file: File): Promise<Attachment> {
  const problem = fileProblem(file);
  if (problem) throw new Error(problem);
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Couldn't read that file. Try another."));
    r.readAsDataURL(file);
  });
  return {
    file: {
      name: file.name,
      mediaType: fileMediaType(file) ?? "text/plain",
      data: url.split(",")[1] ?? "",
    },
    size: file.size,
  };
}
