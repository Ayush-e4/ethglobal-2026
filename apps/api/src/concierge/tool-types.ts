import type { Answer, Card } from "@app/shared";
import type { User } from "../db/schema";
import type { EnsService } from "../ens/service";
import type { AuctionOutcome } from "../market/auctions";
import type { Market, MarketAgent, MarketOffer } from "./market";

/** What the tools can reach, and whose chat this is. */
export interface ToolDeps {
  market: Market;
  saveQuotes: (chatId: string, offers: MarketOffer[]) => Promise<void>;
  /** Makes an auction's outcome public (absent: not recorded). */
  recordAuction?: (a: AuctionOutcome) => Promise<void>;
  hire: (
    user: User,
    chatId: string,
    quoteKey: string,
  ) => Promise<{
    id: string;
    title: string;
    feeUnits: bigint;
    priceUnits?: bigint | null; // the price of what it buys, in the same escrow
    undoUntil: Date | null;
    payTx: string | null;
    sealed?: "verified" | "unverified"; // booked sealed to the agent's key
  }>;
  /** ENS names for agents: badges on cards, lookups by name, profiles (absent: ENS is off). */
  ens?: Pick<EnsService, "badges" | "find" | "profile" | "refusal" | "sealing">;
  /** Pays a lookup agent its small fee from the chat's lookup limit, and gets its answer. */
  ask?: (
    user: User,
    chatId: string,
    agent: MarketAgent,
    input: Record<string, unknown>,
  ) => Promise<{
    answer: Answer;
    payTx: string;
    feeUnits: bigint;
    sealed?: "verified" | "unverified"; // asked sealed to the agent's key
  }>;
}
export interface ToolContext {
  user: User;
  chatId: string;
}

export interface ToolOutcome {
  result: string; // what Claude reads
  card?: Card; // what the app draws
  isError?: boolean;
}

/** A tool as the model sees it: provider-neutral (brain/tool-defs.ts turns it into a function tool). */
export interface ToolDef {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties?: Record<string, Record<string, unknown>>;
    required?: string[];
  };
}
