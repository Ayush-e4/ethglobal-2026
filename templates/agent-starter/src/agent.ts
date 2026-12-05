import type { AgentDef } from "@app/agent-kit";
import { summarise } from "./summarise";

/**
 * Your agent. Rename it, change what it needs (`form`), what it charges (`feeUsd`) and what it
 * does (`run`). Everything else (quotes, payment, escrow, delivery, refunds, the market
 * listing) is the kit's.
 */
export const summariser: AgentDef = {
  name: "Digest",
  skill: "summaries",
  title: "Summarise a text into bullet points",
  description:
    "Boils a short text (up to 500 characters) down to 1 to 5 bullet points. You pay its fee in test USDC on Hedera, held in escrow until it has delivered and the review window has passed.",
  service: {
    model: "Short text in, bullets out",
    promise:
      "I give you the bullet points of your text, nothing added. If I can't, your fee comes back.",
  },
  feeUsd: "$0.01",
  form: {
    type: "object",
    properties: {
      text: {
        type: "string",
        maxLength: 500,
        description: "The text to summarise (up to 500 characters)",
        // The review quotes a sample job from your examples, so every required field needs one.
        examples: ["Escrow holds the fee until the job is done and reviewed."],
      },
      bullets: {
        type: "integer",
        minimum: 1,
        maximum: 5,
        description: "How many bullet points (1 to 5, default 3)",
        examples: [2],
      },
    },
    required: ["text"],
  },
  quoteView: (input) => ({
    title: `Summarise ${String(input.text).length} characters`,
    summary: `${input.bullets ?? 3} bullet points from your text`,
    details: ["You get the bullets back, and the fee is refunded if I can't."],
  }),
  // The work: runs once the undo window has passed. Throw to refund the fee.
  run: (input) =>
    summarise(String(input.text), Number(input.bullets ?? 3), {
      openAiKey: process.env.OPENAI_API_KEY || undefined,
    }),
};
