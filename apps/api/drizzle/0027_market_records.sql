CREATE TABLE "market_agents" (
	"address" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"skill" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"endpoint" text NOT NULL,
	"hedera_account" text NOT NULL,
	"erc8004_id" text,
	"fee_units" bigint NOT NULL,
	"kind" text DEFAULT 'booking' NOT NULL,
	"form" jsonb,
	"service" jsonb,
	"guest" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"listing_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_deliveries" (
	"escrow_id" text NOT NULL,
	"status" text NOT NULL,
	"agent" text NOT NULL,
	"task" text NOT NULL,
	"quote_key" text NOT NULL,
	"result_hash" text,
	"signature" text NOT NULL,
	"hcs_seq" integer,
	"hcs_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_deliveries_escrow_id_status_pk" PRIMARY KEY("escrow_id","status")
);
--> statement-breakpoint
CREATE TABLE "market_disputes" (
	"hire_id" uuid PRIMARY KEY NOT NULL,
	"agent" text NOT NULL,
	"escrow_id" text NOT NULL,
	"reason" text NOT NULL,
	"outcome" text NOT NULL,
	"hcs_seq" integer,
	"hcs_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent" text NOT NULL,
	"skill" text NOT NULL,
	"fee_units" bigint NOT NULL,
	"kind" text NOT NULL,
	"form" jsonb,
	"service" jsonb,
	"payload" jsonb NOT NULL,
	"digest" text NOT NULL,
	"signature" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"hcs_seq" integer,
	"hcs_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_ratings" (
	"hire_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"agent" text NOT NULL,
	"escrow_id" text NOT NULL,
	"score" smallint NOT NULL,
	"hcs_seq" integer,
	"hcs_tx" text,
	"erc8004_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"job" text NOT NULL,
	"task" text NOT NULL,
	"mandate_id" text NOT NULL,
	"payer" text NOT NULL,
	"pay_to" text NOT NULL,
	"amount_units" bigint NOT NULL,
	"hedera_tx" text NOT NULL,
	"hcs_seq" integer,
	"hcs_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_reviews" ADD COLUMN "hcs_seq" integer;--> statement-breakpoint
ALTER TABLE "agent_reviews" ADD COLUMN "hcs_tx" text;--> statement-breakpoint
ALTER TABLE "agent_reviews" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "market_disputes" ADD CONSTRAINT "market_disputes_hire_id_hires_id_fk" FOREIGN KEY ("hire_id") REFERENCES "public"."hires"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_ratings" ADD CONSTRAINT "market_ratings_hire_id_hires_id_fk" FOREIGN KEY ("hire_id") REFERENCES "public"."hires"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_ratings" ADD CONSTRAINT "market_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_deliveries_agent_idx" ON "market_deliveries" USING btree ("agent");--> statement-breakpoint
CREATE INDEX "market_disputes_agent_idx" ON "market_disputes" USING btree ("agent");--> statement-breakpoint
CREATE UNIQUE INDEX "market_listings_digest_idx" ON "market_listings" USING btree ("agent","digest");--> statement-breakpoint
CREATE INDEX "market_ratings_agent_idx" ON "market_ratings" USING btree ("agent");--> statement-breakpoint
CREATE UNIQUE INDEX "market_receipts_tx_idx" ON "market_receipts" USING btree ("hedera_tx");--> statement-breakpoint
-- World ID is no longer what makes someone answer for an agent: its owner is the signed-in
-- person whose agent key signed that they run it.
UPDATE "agent_reviews" SET "operator" = 'person' WHERE "operator" = 'verified-person';
