CREATE TABLE "market_auctions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"skill" text NOT NULL,
	"asked" integer NOT NULL,
	"bids" integer NOT NULL,
	"winner" text NOT NULL,
	"winner_name" text NOT NULL,
	"winning_units" bigint NOT NULL,
	"commitment" text NOT NULL,
	"hcs_seq" integer,
	"hcs_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "market_auctions_created_idx" ON "market_auctions" USING btree ("created_at");