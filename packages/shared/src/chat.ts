import { z } from "zod";
import { AuctionSchema, BidSchema, ChoiceSchema } from "./auction";
import { McpApprovalCardSchema, McpApprovalSchema } from "./mcp";
import { StandingAnswerSchema, StandingOrderCardSchema } from "./standing";

/** What the concierge streams to the app: text deltas, plus cards the app draws (agents, quotes). */
const units = z.string().regex(/^\d+$/); // USDC base units (6 decimals)

/** Agents from the market that can do what the user asked. */
export const AgentsCardSchema = z.object({
  type: z.literal("agents"),
  skill: z.string(),
  agents: z.array(
    z.object({
      name: z.string(),
      skill: z.string(),
      title: z.string(),
      description: z.string(),
      priceUnits: units,
      agent: z.string(), // EVM address: the key that signs its listing, offers and deliveries
      endpoint: z.string(),
      model: z.string().optional(), // how it does the job, e.g. "Book and keep watching"
      delivered: z.number().optional(), // paid jobs it delivered (its own signed records)
      disputes: z.number().optional(), // of those, how many a buyer reported (on the public record)
      rating: z.object({ average: z.number(), count: z.number().int() }).optional(), // from paid hires
      kind: z.enum(["booking", "lookup"]).optional(), // a lookup's fee is per lookup
      ens: z.string().optional(), // the ENS name it claims (shown only when it could be checked)
      ensStatus: z.enum(["verified", "mismatch"]).optional(), // does the name resolve to this agent?
    }),
  ),
});

/** Choices to tap: each sends its `reply` as the user's next message. */
export const OptionsCardSchema = z.object({
  type: z.literal("options"),
  question: z.string(),
  options: z
    .array(z.object({ label: z.string(), detail: z.string().optional(), reply: z.string() }))
    .min(2)
    .max(5),
});

/** Live, firm quotes for one job, best first. Tapping one sends its `reply`. */
export const QuotesCardSchema = z.object({
  type: z.literal("quotes"),
  skill: z.string(),
  reason: z.string(), // why the first one is the default pick
  quotes: z.array(
    z.object({
      key: z.string(), // the agent's quote id (the offer it signed)
      title: z.string(),
      note: z.string(),
      feeUnits: units, // the agent's fee
      itemTotal: z.number().optional(), // what the room / ticket costs
      priceUnits: units.optional(), // that price, paid into escrow with the fee (testnet scale)
      itemCurrency: z.string().optional(),
      reply: z.string(),
      // The offer at a glance (from the agent; images are https only).
      tag: z.string().optional(), // why it's here: "Cheapest", "Best rated"
      images: z.array(z.string().startsWith("https://")).max(4).optional(),
      rating: z
        .object({
          stars: z.number().optional(),
          score: z.number().optional(),
          reviews: z.number().optional(),
        })
        .optional(),
      location: z.string().optional(),
      details: z.array(z.string()).max(6).optional(),
      refundable: z.boolean().optional(),
      model: z.string().optional(), // its agent's way of doing the job
      promise: z.string().optional(), // in the agent's own words
      agentRating: z.object({ average: z.number(), count: z.number().int() }).optional(), // its agent's, by verified people
      agentEns: z.string().optional(), // its agent's ENS name
      agentEnsStatus: z.enum(["verified", "mismatch"]).optional(), // does that name resolve to the agent?
      // Asked sealed (post-quantum, to the agent's key): "verified" when its ENS name commits to
      // that key, "unverified" when only its listing does.
      sealed: z.enum(["verified", "unverified"]).optional(),
      bid: BidSchema.optional(), // its place in the auction for this job
    }),
  ),
  auction: AuctionSchema.optional(), // how the request for quotes went
});

/** A hire: its fee is held in escrow, undoable until `undoUntil`; live status by `hireId`. */
export const HireCardSchema = z.object({
  type: z.literal("hire"),
  hireId: z.string(),
  title: z.string(),
  feeUnits: units,
  undoUntil: z.string(), // ISO
  payTx: z.string(), // the Hedera transaction that holds the fee
  sealed: z.enum(["verified", "unverified"]).optional(), // booked sealed to the agent's key
});

/**
 * Before the concierge can pay an agent from the user's own (Face ID) wallet: a spending limit
 * for that agent in this chat, approved with Face ID. Once approved, the app sends `reply` as the
 * user, to carry on with what they asked.
 */
export const LimitCardSchema = z.object({
  type: z.literal("limit"),
  agentName: z.string(),
  payee: z.string().regex(/^0x[0-9a-fA-F]{40}$/), // the one agent it may pay
  budgetUnits: units,
  capUnits: units, // the most for one payment
  hours: z.number().int().positive(),
  reply: z.string(),
  standingOrderId: z.string().uuid().optional(), // for a standing order: approving starts it
});

/**
 * Before booking: who it's for. The app shows the account's saved travellers (or a form for
 * someone new), kept out of the chat and the model. Once chosen, the app sends `reply` as the user.
 */
export const TravellerCardSchema = z.object({
  type: z.literal("traveller"),
  agentName: z.string(),
  reply: z.string(),
});

/** Where a reply's facts from the web came from (web search citations), to check them. */
export const SourcesCardSchema = z.object({
  type: z.literal("sources"),
  sources: z.array(z.object({ title: z.string(), url: z.string().startsWith("https://") })).max(8),
});

/** Photos someone sent with a message: small thumbnails to show it (Claude saw the full ones). */
export const PhotosCardSchema = z.object({
  type: z.literal("photos"),
  thumbs: z
    .array(
      z
        .string()
        .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/)
        .max(120_000),
    )
    .min(1)
    .max(3),
});

/** A lookup agent's answer, with what it cost and the payment on Hedera. */
export const AnswerCardSchema = z.object({
  type: z.literal("answer"),
  agentName: z.string(),
  skill: z.string(),
  title: z.string(),
  lines: z.array(z.object({ label: z.string(), value: z.string() })).max(12),
  source: z.string(),
  feeUnits: units,
  payTx: z.string(),
  sealed: z.enum(["verified", "unverified"]).optional(), // asked sealed to the agent's key
  choice: ChoiceSchema.optional(), // which agent answered and why
});

/**
 * Files the assistant made by running code (a chart, a CSV): a download link each, on this app's
 * own origin (`/api/code-files/...`). They expire with the code's sandbox (~20 idle minutes).
 */
export const FilesCardSchema = z.object({
  type: z.literal("files"),
  files: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        url: z.string().regex(/^\/api\/code-files\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/),
      }),
    )
    .min(1)
    .max(6),
  expiresAt: z.string().optional(), // ISO: about when the links stop working
});

/**
 * What a browsing agent saw (docs/browser.md): a few of its steps' screenshots, each read through
 * the owner-only API proxy (`/api/chats/:id/hires/:hireId/shots/:n`, `n` the step), with the
 * step's short label. The agent keeps them for a while (an hour by default); then the link is 410.
 */
export const ScreenshotsCardSchema = z.object({
  type: z.literal("screenshots"),
  hireId: z.string(),
  agentName: z.string(),
  items: z
    .array(
      z.object({
        n: z.number().int().positive(),
        url: z
          .string()
          .regex(/^\/api\/chats\/[0-9a-f-]{36}\/hires\/[0-9a-f-]{36}\/shots\/\d{1,6}$/),
        caption: z.string().max(120),
        at: z.string(), // ISO: when it was taken
      }),
    )
    .min(1)
    .max(4),
});

export const CardSchema = z.discriminatedUnion("type", [
  AgentsCardSchema,
  OptionsCardSchema,
  QuotesCardSchema,
  HireCardSchema,
  LimitCardSchema,
  TravellerCardSchema,
  SourcesCardSchema,
  PhotosCardSchema,
  AnswerCardSchema,
  FilesCardSchema,
  ScreenshotsCardSchema,
  McpApprovalCardSchema, // the person's own tool needs their OK (./mcp.ts)
  StandingOrderCardSchema, // a paid check on a schedule, waiting for Start (./standing.ts)
]);
export type Card = z.infer<typeof CardSchema>;

export const ConciergeEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({ type: z.literal("card"), card: CardSchema }),
  // e.g. "Looking at the market"; `detail` adds specifics such as the web search query.
  z.object({ type: z.literal("status"), label: z.string(), detail: z.string().optional() }),
  // A turn (one reply) changed state; first event of every stream (docs/chat-protocol.md).
  z.object({
    type: z.literal("turn"),
    id: z.string(),
    state: z.enum(["queued", "running", "done", "stopped", "error"]),
    position: z.number().int().min(1).optional(), // place in the chat's queue, 1 = next
  }),
  // The model's reasoning summary as it writes it: the app shows a one-line "Thinking: …".
  z.object({ type: z.literal("thinking"), delta: z.string() }),
  // Up to three short follow-ups the person might send next, right before `done`.
  z.object({
    type: z.literal("suggestions"),
    items: z.array(z.string().max(80)).max(3),
  }),
  // Memory changed during this reply: the app shows "Memory updated" with Undo (undo of an add is
  // DELETE /memories/:id; undo of a delete is POST /memories/:id/restore).
  z.object({
    type: z.literal("memory"),
    op: z.enum(["add", "update", "supersede", "delete", "restore"]),
    id: z.string(),
    content: z.string(),
  }),
  // A background task started or moved on: the app shows a live run chip.
  z.object({
    type: z.literal("run"),
    id: z.string(),
    title: z.string(),
    status: z.enum(["queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"]),
  }),
  z.object({ type: z.literal("done"), messageId: z.string() }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type ConciergeEvent = z.infer<typeof ConciergeEventSchema>;

/** A photo for Claude to read (resized on the device first, so it stays small). */
export const ImageSchema = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z
    .string()
    .max(3_000_000)
    .regex(/^[A-Za-z0-9+/=]+$/), // base64
});
export type ChatImage = z.infer<typeof ImageSchema>;

/** One PDF or text file for the model to read (base64; one per message, 4 MB at most). */
export const FILE_TYPE = /^(application\/pdf|text\/[a-z0-9.+-]+)$/;
export const FileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\\/\0]+$/),
  mediaType: z.string().regex(FILE_TYPE),
  data: z
    .string()
    .max(5_600_000) // 4 MB of file is about 5.4 MB of base64
    .regex(/^[A-Za-z0-9+/=]+$/),
});
export type ChatFile = z.infer<typeof FileSchema>;

/** A message: text, photos, a file, or any of them (with a thumbnail of each photo to keep). */
export const SendMessageSchema = z
  .object({
    text: z.string().trim().max(4000).default(""),
    images: z.array(ImageSchema).max(3).default([]),
    files: z.array(FileSchema).max(1).default([]),
    thumbs: PhotosCardSchema.shape.thumbs.optional(),
    // The client's own id for this send: a retried POST attaches to the same turn, never a second.
    clientId: z.string().uuid().optional(),
    // Approve / Decline on an `mcp_approval` card, Start / Not now on a `standing_order` card:
    // the server writes the message's words.
    mcpApproval: McpApprovalSchema.optional(),
    standingOrder: StandingAnswerSchema.optional(),
  })
  .refine(
    (m) => !!(m.text || m.images.length || m.files.length || m.mcpApproval || m.standingOrder),
    "a message, a photo, a file or an answer to a card",
  );
