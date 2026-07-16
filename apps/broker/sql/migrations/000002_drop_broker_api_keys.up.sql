-- Drop the orphaned local api_keys table (KEYVAL-19).
--
-- admin-api is the single owner of API keys (separate DB, sha256-hashed
-- rb_-prefixed tokens); nothing in this schema FKs api_keys, so it can be
-- dropped outright. customers is retained: it is still FK'd by
-- optimizations, constraints, and vehicles.

DROP INDEX IF EXISTS "idx_api_keys_customer_id_created_at_desc_active";
DROP INDEX IF EXISTS "idx_api_keys_customer_id";

DROP TABLE IF EXISTS "api_keys";
