-- Hand-edited. drizzle-kit emitted DROP TABLE "provider_access_methods" as the
-- first statement and the two new columns as ADD COLUMN ... NOT NULL. Both are
-- wrong here: the drop would destroy the data the backfill reads, and unlike
-- migration 0005 the "the table is empty" argument no longer holds -- providers
-- has rows (verified with `select count(*) from providers` before writing this).
-- So the columns come in nullable, are backfilled, and only then tighten.
ALTER TABLE "providers" ADD COLUMN "communication_method_id" integer;--> statement-breakpoint
ALTER TABLE "providers" ADD COLUMN "connection_url" text;--> statement-breakpoint

-- DISTINCT ON keeps the oldest still-active access method per provider. Any
-- further one is discarded, which is precisely the point of collapsing to 1:1
-- (AD-040); soft-deleted ones go with the table below.
UPDATE "providers" p SET
	"communication_method_id" = a."communication_method_id",
	"connection_url"          = a."url"
FROM (
	SELECT DISTINCT ON (provider_id) provider_id, communication_method_id, url
	FROM "provider_access_methods"
	WHERE deleted_at IS NULL
	ORDER BY provider_id, created_at, id
) a
WHERE a.provider_id = p.id;--> statement-breakpoint

-- Deliberately no COALESCE fallback: a provider whose access methods were all
-- soft-deleted stays NULL and fails loudly right here, rather than being
-- published to the broker with an endpoint nobody chose.
ALTER TABLE "providers" ALTER COLUMN "communication_method_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "providers" ALTER COLUMN "connection_url" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "providers" ADD CONSTRAINT "providers_communication_method_id_communication_methods_id_fk" FOREIGN KEY ("communication_method_id") REFERENCES "public"."communication_methods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_providers_communication_method_id" ON "providers" USING btree ("communication_method_id");--> statement-breakpoint

DROP TABLE "provider_access_methods" CASCADE;
