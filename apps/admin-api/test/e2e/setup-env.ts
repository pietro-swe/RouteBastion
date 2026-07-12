import { inject } from "vitest";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = inject("databaseUrl");
process.env.REDIS_HOST = inject("redisHost");
process.env.REDIS_PORT = String(inject("redisPort"));
process.env.REDIS_PASSWORD = "";
process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.RESEND_API_KEY = "test-resend-key";
