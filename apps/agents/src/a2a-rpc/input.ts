import { checkForm, type Form, type FormValue } from "@app/shared";
import { data, readMessage, text } from "./protocol";
import type { Message, Part } from "./types";

export type Input =
  | { ok: true; values: Record<string, FormValue>; guest?: Record<string, unknown> }
  | { ok: false; parts: Part[] };

/** What the agent asks for: its form as JSON Schema (a data part) and a sentence for people. */
export function askFor(form: Form, why: string): Part[] {
  const names = Object.keys(form.properties).join(", ");
  return [
    text(`${why} Send a data part with: ${names}.`),
    data({ schema: form, required: form.required }),
  ];
}

/**
 * The job's input from a message: a data part's fields (the form's own names; `guest` for the
 * traveller of a booking), or, when there is only text and the form has exactly one required
 * string field, that text. Anything else comes back as input-required with the form.
 */
export function inputFrom(form: Form, m: Message, prior: Record<string, FormValue> = {}): Input {
  const { words, fields } = readMessage(m);
  const { guest, ...rest } = fields;
  const given: Record<string, unknown> = { ...prior, ...rest };
  const strings = form.required.filter((n) => form.properties[n]?.type === "string");
  const only = strings.length === 1 && form.required.length === 1 ? strings[0] : undefined;
  if (words && only && !Object.keys(rest).length) given[only] = words;
  const checked = checkForm(form, given, { coerce: true });
  if (!checked.ok)
    return {
      ok: false,
      parts: askFor(
        form,
        words && !only
          ? `This agent needs structured input, not free text (${checked.problems.join("; ")}).`
          : `The request is incomplete: ${checked.problems.join("; ")}.`,
      ),
    };
  const g = guest && typeof guest === "object" ? (guest as Record<string, unknown>) : undefined;
  return { ok: true, values: checked.values, ...(g ? { guest: g } : {}) };
}
