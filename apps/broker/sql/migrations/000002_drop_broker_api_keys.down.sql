-- Recreate api_keys as it existed before migration 000002.

CREATE TABLE "api_keys" (
  "id" uuid PRIMARY KEY NOT NULL DEFAULT (uuid_generate_v4()),
  "customer_id" uuid NOT NULL,
  "key_hash" text UNIQUE NOT NULL,
  "revoked_at" timestamp DEFAULT null,
  "last_used_at" timestamp DEFAULT null,
  "created_at" timestamp NOT NULL DEFAULT (now())
);

ALTER TABLE "api_keys" ADD FOREIGN KEY ("customer_id") REFERENCES "customers" ("id");

CREATE INDEX "idx_api_keys_customer_id" ON "api_keys" ("customer_id");
CREATE INDEX "idx_api_keys_customer_id_created_at_desc_active" ON "api_keys" ("customer_id", "created_at" DESC) WHERE revoked_at IS NULL;
