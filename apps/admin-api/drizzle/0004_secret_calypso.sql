CREATE TABLE "communication_methods" (
	"id" integer PRIMARY KEY NOT NULL,
	"label" text NOT NULL
);
--> statement-breakpoint
-- Hand-appended: idempotent seed of the two values that exist today (PROV-22).
INSERT INTO "communication_methods" ("id", "label") VALUES
	(1, 'HTTP'),
	(2, 'Protocol Buffers')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "provider_access_methods" DROP COLUMN "communication_method";--> statement-breakpoint
ALTER TABLE "provider_access_methods" ADD COLUMN "communication_method_id" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_access_methods" ADD CONSTRAINT "provider_access_methods_communication_method_id_communication_methods_id_fk" FOREIGN KEY ("communication_method_id") REFERENCES "public"."communication_methods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_provider_access_methods_communication_method_id" ON "provider_access_methods" USING btree ("communication_method_id");--> statement-breakpoint
DROP TYPE "public"."communication_method";
