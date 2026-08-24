// biome-ignore-all lint: Output error to the console and exit with a non-zero code if the environment variables are invalid
import "dotenv/config";
import z from "zod";

const schema = z.object({
	NODE_ENV: z
		.enum(["development", "production", "test"])
		.default("development"),
	PORT: z.coerce.number().default(3000),
	DATABASE_URL: z.string(),
	REDIS_HOST: z.string(),
	REDIS_PORT: z.coerce.number().default(6379),
	REDIS_PASSWORD: z.string(),
	// The broker's cache. The Admin API is the publishing side of the
	// vendor-configuration handoff its engine reads.
	BROKER_REDIS_HOST: z.string(),
	BROKER_REDIS_PORT: z.coerce.number().default(6379),
	BROKER_REDIS_PASSWORD: z.string().default(""),
	JWT_ACCESS_SECRET: z.string(),
	JWT_REFRESH_SECRET: z.string(),
	ACCESS_TTL: z.coerce.number().default(900),
	REFRESH_IDLE_TTL: z.coerce.number().default(604_800),
	REFRESH_ABSOLUTE_TTL: z.coerce.number().default(2_592_000),
	INVITE_TTL: z.coerce.number().default(259_200),
	RESET_TTL: z.coerce.number().default(3_600),
	RESEND_API_KEY: z.string(),
	EMAIL_FROM: z.string().default("onboarding@resend.dev"),
	ADMIN_UI_URL: z.string().default("http://localhost:5173"),
	THROTTLE_LOGIN_LIMIT: z.coerce.number().default(5),
	THROTTLE_LOGIN_TTL: z.coerce.number().default(60),
	GRPC_URL: z.string().default("0.0.0.0:5000"),
	// Per-probe budget for the health checks. Keep it below the compose
	// healthcheck timeout (5s) so a hung dependency yields a real 503 that
	// names the culprit, instead of Docker killing the probe with no answer.
	HEALTH_TIMEOUT_MS: z.coerce.number().default(2000),
	// Resource ceilings for the health check. Generous on purpose: every
	// indicator shares one /health, so a tight threshold turns into a 503,
	// which turns into an unhealthy container, which stops the broker from
	// starting at all. Calibrate against measured usage, not intuition.
	HEALTH_HEAP_THRESHOLD_MB: z.coerce.number().default(512),
	HEALTH_RSS_THRESHOLD_MB: z.coerce.number().default(1024),
	HEALTH_DISK_PATH: z.string().default("/"),
	HEALTH_DISK_THRESHOLD_PERCENT: z.coerce.number().min(0).max(1).default(0.95),
});

const result = schema.safeParse(process.env);

if (!result.success) {
	console.error(
		"Invalid environment variables:",
		z.prettifyError(result.error),
	);

	process.exit(1);
}

export type Env = z.output<typeof schema>;

export const env = result.data;

export default () => result.data;
