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
	}
}

let container: StartedPostgreSqlContainer;
let redisContainer: StartedTestContainer;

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
}

export async function teardown() {
	await container?.stop();
	await redisContainer?.stop();
}
