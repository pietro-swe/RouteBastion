CREATE TABLE "adapters" (
	"id" integer PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL
);
--> statement-breakpoint
-- Hand-appended: idempotent seed. "key" is the cross-service contract and
-- matches vendorrouter.AdapterGoogleFleetRouting / AdapterGoogleRoutes /
-- AdapterFake verbatim; the integer id never leaves the Admin API.
INSERT INTO "adapters" ("id", "key", "label") VALUES
	(1, 'google-fleet-routing', 'Google Cloud Fleet Routing'),
	(2, 'google-routes', 'Google Maps Routes'),
	(3, 'fake', 'Fake Route Optimizer (desenvolvimento)')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE "price_types" (
	"id" integer PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL
);
--> statement-breakpoint
-- Hand-appended: idempotent seed. Maps to engine.PriceType by key, NOT by id
-- -- that enum's iota starts at 0 and these ids are constrained to positive.
INSERT INTO "price_types" ("id", "key", "label") VALUES
	(1, 'PER_REQUEST', 'Por requisição'),
	(2, 'PER_WAYPOINT', 'Por waypoint')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE "provider_pricing" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider_id" uuid NOT NULL,
	"price_type_id" integer NOT NULL,
	"price" numeric(12, 6) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_security_certificates" (
	"provider_id" uuid NOT NULL,
	"certificate_id" integer NOT NULL,
	CONSTRAINT "provider_security_certificates_provider_id_certificate_id_pk" PRIMARY KEY("provider_id","certificate_id")
);
--> statement-breakpoint
CREATE TABLE "security_certificates" (
	"id" integer PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL
);
--> statement-breakpoint
-- Hand-appended: idempotent seed of the eleven values of
-- engine.SecurityCertificate, listed in the order of its iota. The key, not
-- the position, is what the publisher maps on.
INSERT INTO "security_certificates" ("id", "key", "label") VALUES
	(1, 'ISO_IEC_27001', 'ISO/IEC 27001'),
	(2, 'ISO_IEC_27017', 'ISO/IEC 27017'),
	(3, 'ISO_IEC_27018', 'ISO/IEC 27018'),
	(4, 'SOC1', 'SOC 1'),
	(5, 'SOC2', 'SOC 2'),
	(6, 'SOC3', 'SOC 3'),
	(7, 'PCI_DSS', 'PCI DSS'),
	(8, 'HIPAA', 'HIPAA'),
	(9, 'FedRAMP', 'FedRAMP'),
	(10, 'CSA_STAR', 'CSA STAR'),
	(11, 'HITRUST_CSF', 'HITRUST CSF')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "provider_constraints" RENAME COLUMN "max_waypoints_per_request" TO "max_sync_waypoints";--> statement-breakpoint
-- Hand-edited: communication_methods is the one table here that already
-- holds rows (seeded in 0004), so a straight ADD COLUMN ... NOT NULL would
-- fail. Add it nullable, backfill by id, then tighten.
ALTER TABLE "communication_methods" ADD COLUMN "key" text;--> statement-breakpoint
UPDATE "communication_methods" SET "key" = 'HTTP' WHERE "id" = 1;--> statement-breakpoint
UPDATE "communication_methods" SET "key" = 'PROTOCOL_BUFFERS' WHERE "id" = 2;--> statement-breakpoint
ALTER TABLE "communication_methods" ALTER COLUMN "key" SET NOT NULL;--> statement-breakpoint
-- The four NOT NULL columns below carry no default and no backfill. That is
-- correct only because providers (and therefore every provider_* satellite)
-- is empty at this point in the project's history -- verified with
-- `select count(*) from providers` -> 0. Against a populated database the
-- same change would need ADD ... DEFAULT, an UPDATE, then DROP DEFAULT.
ALTER TABLE "provider_constraints" ADD COLUMN "max_async_waypoints" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_constraints" ADD COLUMN "sla" numeric(5, 2) NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_features" ADD COLUMN "supports_textual_address" boolean NOT NULL;--> statement-breakpoint
ALTER TABLE "providers" ADD COLUMN "adapter_id" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_pricing" ADD CONSTRAINT "provider_pricing_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_pricing" ADD CONSTRAINT "provider_pricing_price_type_id_price_types_id_fk" FOREIGN KEY ("price_type_id") REFERENCES "public"."price_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_security_certificates" ADD CONSTRAINT "provider_security_certificates_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_security_certificates" ADD CONSTRAINT "provider_security_certificates_certificate_id_security_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."security_certificates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "adapters_key_unique" ON "adapters" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "price_types_key_unique" ON "price_types" USING btree ("key");--> statement-breakpoint
CREATE INDEX "idx_provider_pricing_provider_id" ON "provider_pricing" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "idx_provider_security_certificates_provider_id" ON "provider_security_certificates" USING btree ("provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "security_certificates_key_unique" ON "security_certificates" USING btree ("key");--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_adapter_id_adapters_id_fk" FOREIGN KEY ("adapter_id") REFERENCES "public"."adapters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "communication_methods_key_unique" ON "communication_methods" USING btree ("key");--> statement-breakpoint
CREATE INDEX "idx_providers_adapter_id" ON "providers" USING btree ("adapter_id");
