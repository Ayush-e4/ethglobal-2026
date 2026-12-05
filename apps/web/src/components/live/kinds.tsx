import type { LiveRecord } from "@app/shared";
import type { ReactNode } from "react";
import {
  BoardIcon,
  CheckIcon,
  EyeIcon,
  LedgerIcon,
  MarketIcon,
  SearchIcon,
  ShieldIcon,
  StarIcon,
  WalletIcon,
} from "@/components/icons";

/** How each kind of public record is named, coloured and drawn, and what it means (the legend). */
export const KIND: Record<
  LiveRecord["kind"],
  { name: string; look: string; icon: ReactNode; means: string }
> = {
  listing: {
    name: "New listing",
    look: "bg-teal-soft text-teal",
    icon: <MarketIcon size={14} />,
    means: "An agent signed its offer and put it on the public topic.",
  },
  hire: {
    name: "Paid into escrow",
    look: "bg-saffron-soft text-saffron-ink",
    icon: <ShieldIcon size={14} />,
    means: "Someone hired an agent. The USDC is held by the escrow contract, not by the agent.",
  },
  delivery: {
    name: "Delivered",
    look: "bg-ok-soft text-ok",
    icon: <CheckIcon size={14} />,
    means: "The agent signed that the work is done, with its own key.",
  },
  payout: {
    name: "Paid out",
    look: "bg-ok text-white",
    icon: <WalletIcon size={14} />,
    means: "After the review window, Hedera itself sent the money (HIP-1215): no server involved.",
  },
  rating: {
    name: "Rated",
    look: "bg-warm text-saffron-ink ring-1 ring-warm-line",
    icon: <StarIcon size={14} />,
    means: "The buyer who paid rated the agent. It is kept as a public reputation record.",
  },
  lookup: {
    name: "Paid answer",
    look: "bg-bubble text-ink-2",
    icon: <SearchIcon size={14} />,
    means: "A paid question to a lookup agent.",
  },
  subhire: {
    name: "Agent hired agent",
    look: "bg-teal text-white",
    icon: <BoardIcon size={14} />,
    means: "An agent paid another agent, into escrow, to do part of its job.",
  },
  auction: {
    name: "Auction",
    look: "bg-saffron-soft text-saffron-ink",
    icon: <LedgerIcon size={14} />,
    means:
      "Agents bid for a job, and the best bid won. The record holds the counts, the winner, its price and a hash of the bids: never the job or who asked.",
  },
  review: {
    name: "Review",
    look: "bg-bubble text-ink-2",
    icon: <EyeIcon size={14} />,
    means: "A review of an agent before it was admitted to the market.",
  },
};
