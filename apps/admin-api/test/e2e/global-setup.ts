import {
	PostgreSqlContainer,
	type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import type { TestProject } from "vitest/node";

declare module "vitest" {
	export interface ProvidedContext {
		databaseUrl: string;
		redisHost: string;
		redisPort: number;
		brokerRedisHost: string;
		brokerRedisPort: number;
	}
}

let container: StartedPostgreSqlContainer;
let redisContainer: StartedTestContainer;
let brokerRedisContainer: StartedTestContainer;

export async function setup(project: TestProject) {
	container = await new PostgreSqlContainer("postgres:18").start();

	const databaseUrl = container.getConnectionUri();

	const pool = new Pool({ connectionString: databaseUrl });
	const db = drizzle(pool);
	await migrate(db, { migrationsFolder: "./drizzle" });
	await pool.end();

	project.provide("databaseUrl", databaseUrl);

	redisContainer = await new GenericContainer("redis:7")
		.withExposedPorts(6379)
		.start();

	project.provide("redisHost", redisContainer.getHost());
	project.provide("redisPort", redisContainer.getMappedPort(6379));

	// A second, separate Redis - not a second database on the first one.
	// AD-029 makes the two caches independent, and the likeliest wiring bug is
	// pointing both REDIS and BROKER_REDIS at the same connection. Sharing one
	// container here would make that bug invisible, because both entries would
	// report identically.
	brokerRedisContainer = await new GenericContainer("redis:7")
		.withExposedPorts(6379)
		.start();

	project.provide("brokerRedisHost", brokerRedisContainer.getHost());
	project.provide("brokerRedisPort", brokerRedisContainer.getMappedPort(6379));
}

export async function teardown() {
	await container?.stop();
	await redisContainer?.stop();
	await brokerRedisContainer?.stop();
}
