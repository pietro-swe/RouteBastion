import { inject } from "vitest";

// These override whatever `dotenv/config` loaded from apps/admin-api/.env when
// the env schema was imported. Every variable the schema requires *without* a
// default has to be here: .env is gitignored, so on a fresh clone it does not
// exist and a missing one exits the process before a single test runs.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = inject("databaseUrl");
process.env.REDIS_HOST = inject("redisHost");
process.env.REDIS_PORT = String(inject("redisPort"));
process.env.REDIS_PASSWORD = "";
process.env.BROKER_REDIS_HOST = inject("brokerRedisHost");
process.env.BROKER_REDIS_PORT = String(inject("brokerRedisPort"));
process.env.BROKER_REDIS_PASSWORD = "";
process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.RESEND_API_KEY = "test-resend-key";
