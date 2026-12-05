"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type BrainSettings } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { FOLLOW_UPS, MEMORY_MODES, quietProblem } from "@/lib/settings";
import { SectionRetry } from "../LoadError";
import { MemoryList } from "./MemoryList";
import { Segmented } from "./Segmented";

const input =
  "min-h-11 rounded-[14px] border-2 border-line bg-white px-3 text-base focus:border-violet";

/**
 * About you & memory: what the assistant should know in every chat (custom instructions), whether
 * it remembers (on, paused, off), how often it follows up, and quiet hours. The notes it has
 * kept are listed below, each one yours to edit, pin or delete.
 */
export function AboutYou() {
  const [s, setS] = useState<BrainSettings | null>(null);
  const [instructions, setInstructions] = useState("");
  const [quiet, setQuiet] = useState({ start: "", end: "" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<BrainSettings>("/settings")
        .then((r) => {
          setS(r);
          setInstructions(r.customInstructions ?? "");
          setQuiet({ start: r.quietStart ?? "", end: r.quietEnd ?? "" });
          setError(null);
        })
        .catch((err) => setError(friendly(err, "Couldn't load your settings."))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!s && error) return <SectionRetry label="About you & memory" error={error} onRetry={load} />;
  if (!s) return null;

  /** Saves a change (the whole settings object, so nothing else is lost). */
  const save = async (patch: Partial<BrainSettings>, saidSaved?: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setS(await api<BrainSettings>("/settings", { method: "PUT", body: { ...s, ...patch } }));
      if (saidSaved) setNote(saidSaved);
    } catch (err) {
      setError(friendly(err, "Couldn't save that. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const quietError = quietProblem(quiet.start, quiet.end);
  const dirtyQuiet = quiet.start !== (s.quietStart ?? "") || quiet.end !== (s.quietEnd ?? "");
  const hint = (list: { value: string; hint: string }[], v: string) =>
    list.find((o) => o.value === v)?.hint;

  return (
    <section
      id="memory"
      aria-label="About you and memory"
      className="flex scroll-mt-20 flex-col gap-5 rounded-[24px] bg-side p-4 text-sm sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-bold">About you & memory</h2>
        <p className="leading-relaxed text-ink-3">
          What it should know about you, and how much it remembers and follows up on its own.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="instructions" className="font-semibold">
          Custom instructions
        </label>
        <textarea
          id="instructions"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          maxLength={1500}
          rows={4}
          placeholder="e.g. I'm a nurse, keep answers short, and call me Sam."
          className={`${input} resize-y py-2.5 leading-relaxed`}
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{instructions.length} / 1500</span>
          <button
            type="button"
            disabled={busy || instructions === s.customInstructions}
            onClick={() => void save({ customInstructions: instructions.trim() }, "Saved.")}
            className="press min-h-11 rounded-[14px] bg-teal px-4 font-semibold text-white disabled:opacity-50"
          >
            Save instructions
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="font-semibold">Memory</span>
        <Segmented
          label="Memory"
          value={s.memoryMode}
          options={MEMORY_MODES}
          disabled={busy}
          onChange={(v) => void save({ memoryMode: v })}
        />
        <p className="text-ink-3">{hint(MEMORY_MODES, s.memoryMode)}</p>
      </div>

      <div className="flex flex-col gap-2">
        <span className="font-semibold">Follow-ups</span>
        <Segmented
          label="Follow-ups"
          value={s.proactiveLevel}
          options={FOLLOW_UPS}
          disabled={busy}
          onChange={(v) => void save({ proactiveLevel: v })}
        />
        <p className="text-ink-3">{hint(FOLLOW_UPS, s.proactiveLevel)}</p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="font-semibold">Quiet hours</legend>
        <p className="text-ink-3">
          No follow-ups in this window. Reminders set for an exact time still arrive.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            From
            <input
              type="time"
              value={quiet.start}
              onChange={(e) => setQuiet((q) => ({ ...q, start: e.target.value }))}
              className={input}
            />
          </label>
          <label className="flex items-center gap-2">
            to
            <input
              type="time"
              value={quiet.end}
              onChange={(e) => setQuiet((q) => ({ ...q, end: e.target.value }))}
              className={input}
            />
          </label>
          <button
            type="button"
            disabled={busy || !dirtyQuiet || !!quietError}
            onClick={() =>
              void save(
                { quietStart: quiet.start || null, quietEnd: quiet.end || null },
                quiet.start ? "Quiet hours saved." : "Quiet hours removed.",
              )
            }
            className="press min-h-11 rounded-[14px] border-2 border-line bg-white px-4 font-semibold disabled:opacity-50"
          >
            Save
          </button>
        </div>
        {quietError && dirtyQuiet && <p className="text-bad">{quietError}</p>}
        {s.timezone && <p className="text-xs text-muted">Times are in {s.timezone}.</p>}
      </fieldset>

      {note && (
        <p role="status" className="text-ok">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}

      <MemoryList memoryMode={s.memoryMode} />
    </section>
  );
}
