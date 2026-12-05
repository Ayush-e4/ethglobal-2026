import { resolve } from "node:path";
import type { Form, Service } from "@app/shared";
import { z } from "zod";

/** Browse: an agent that does things on websites no API covers. Hired and paid like the others. */
export const BROWSE = {
  env: "BROWSE",
  name: "Browse",
  id: "browse",
  port: 8807,
  feeUsd: "$0.10",
  skill: "browse",
  title: "Do a task on a website",
  description:
    "Opens a real browser on the sites you name and does the task: looks something up, fills a form, collects info across pages. Never logs in, pays or solves CAPTCHAs; asks before submitting anything. Pay on delivery, with an undo window.",
  service: {
    model: "Browse it, hand back the result",
    promise:
      "I only visit the sites you list, and you can watch every step. I stop and hand back at a login, a payment or a CAPTCHA, and ask you before I submit or send anything.",
  } satisfies Service,
} as const;

/** What it needs to quote a job. Published in its signed listing; checked on /quote. */
export const BROWSE_FORM: Form = {
  type: "object",
  properties: {
    goal: {
      type: "string",
      maxLength: 500,
      description: "What to do on the site, in a sentence or two, and what to report back",
      examples: ["Find the cheapest Mystery book and its price"],
    },
    startUrl: {
      type: "string",
      maxLength: 300,
      description: "The https address to open first",
      examples: ["https://books.toscrape.com/"],
    },
    allowedDomains: {
      type: "string",
      maxLength: 300,
      description:
        "Optional: the only sites it may open, comma-separated. Default: the start address's site",
      examples: ["books.toscrape.com"],
    },
    data: {
      type: "string",
      maxLength: 500,
      description:
        "Optional: details to use when filling a form (a name, a date). Never a password or card number",
    },
    allowSubmit: {
      type: "boolean",
      description:
        "Optional: true lets it submit forms and send messages the task asks for. Default false: it asks you first",
    },
  },
  required: ["goal", "startUrl"],
};

export type DriverName = "dom" | "computer";

/** The limits on one job, whatever the model wants. */
export interface BrowseLimits {
  maxSteps: number;
  maxSeconds: number;
  maxTokens: number;
  approvalSeconds: number; // how long it waits for the buyer's answer before handing back
}

// Time to undo before it starts; delivery within 20 min; 15 minutes to report a problem.
const TERMS = { undoSeconds: 60, deliverWithinSeconds: 1200, reviewSeconds: 900 };
/**
 * Screenshots are kept at least until the review window ends, however late in its delivery time
 * the job finished: the buyer checks the result against what it saw (the chat's screenshots card).
 */
export const MIN_SHOT_MINUTES = Math.ceil((TERMS.deliverWithinSeconds + TERMS.reviewSeconds) / 60);

export function loadBrowseConfig(env: Record<string, string | undefined> = process.env) {
  const setup = "run pnpm --filter @app/agents agents-setup";
  const e = z
    .object({
      BROWSE_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, setup),
      BROWSE_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      BROWSE_PORT: z.coerce.number().default(BROWSE.port),
      BROWSE_URL: z.url().optional(),
      MANDATE_REGISTRY_ID: z.string().regex(/^0\.0\.\d+$/),
      FACILITATOR_URL: z.url().default("http://localhost:8790"),
      MARKET_URL: z.url().default("http://localhost:8787"),
      OPENAI_API_KEY: z.string().optional(), // without it, jobs fail and refund (and say why)
      BROWSER_DRIVER: z.enum(["dom", "computer"]).default("dom"),
      BROWSER_MAX_STEPS: z.coerce.number().int().min(1).max(60).default(25),
      BROWSER_MAX_SECONDS: z.coerce.number().int().min(20).max(900).default(300),
      BROWSER_MAX_TOKENS: z.coerce.number().int().min(5000).default(250_000),
      BROWSER_APPROVAL_SECONDS: z.coerce.number().int().min(10).max(900).default(180),
      BROWSER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
      BROWSER_SHOT_MINUTES: z.coerce.number().int().min(1).default(60), // kept this long (MIN_SHOT_MINUTES at least)
      BROWSER_EXECUTABLE_PATH: z.string().optional(), // a Chromium to use instead of Playwright's
    })
    .parse(env);
  return {
    ...BROWSE,
    key: e.BROWSE_PRIVATE_KEY as `0x${string}`,
    accountId: e.BROWSE_ACCOUNT_ID,
    port: e.BROWSE_PORT,
    publicUrl: e.BROWSE_URL ?? `http://localhost:${e.BROWSE_PORT}`,
    registryId: e.MANDATE_REGISTRY_ID,
    facilitatorUrl: e.FACILITATOR_URL,
    marketUrl: e.MARKET_URL,
    driver: e.BROWSER_DRIVER as DriverName,
    limits: {
      maxSteps: e.BROWSER_MAX_STEPS,
      maxSeconds: e.BROWSER_MAX_SECONDS,
      maxTokens: e.BROWSER_MAX_TOKENS,
      approvalSeconds: e.BROWSER_APPROVAL_SECONDS,
    } satisfies BrowseLimits,
    concurrency: e.BROWSER_CONCURRENCY,
    shotMinutes: Math.max(e.BROWSER_SHOT_MINUTES, MIN_SHOT_MINUTES),
    executablePath: e.BROWSER_EXECUTABLE_PATH,
    openAiKey: e.OPENAI_API_KEY,
    dataDir: resolve(import.meta.dirname, "../../.data"),
    terms: TERMS,
  };
}
export type BrowseConfig = ReturnType<typeof loadBrowseConfig>;
