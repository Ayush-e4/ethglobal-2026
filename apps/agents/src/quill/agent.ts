import type { AgentDef } from "../../../../packages/agent-kit/src/index";
import { SCOUT_FORM } from "../scout/config";
import { type QuillDeps, writeBrief } from "./brief";
import { QUILL } from "./config";

/** Quill's definition for the agent kit: the same form as Scout's, a price that follows its queue. */
export const quillDef = (deps: QuillDeps): AgentDef => ({
  name: QUILL.name,
  skill: QUILL.skill,
  title: QUILL.title,
  description: QUILL.description,
  service: QUILL.service,
  form: SCOUT_FORM, // one get_quotes input reaches both agents
  feeUsd: QUILL.pricing.max, // the listed fee is the ceiling: quotes are at or under it
  pricing: QUILL.pricing,
  runTimeoutSeconds: 120,
  quoteView: (input) => ({ summary: `A short brief on: ${String(input.topic).slice(0, 200)}` }),
  run: (input) => writeBrief(String(input.topic), deps),
});
