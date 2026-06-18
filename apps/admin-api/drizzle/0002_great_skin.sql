ALTER TABLE "api_keys" ADD COLUMN "name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "last4" text NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "modified_at" timestamp DEFAULT NULL;