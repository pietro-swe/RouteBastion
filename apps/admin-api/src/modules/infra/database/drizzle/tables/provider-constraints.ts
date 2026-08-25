import { sql } from "drizzle-orm";
import { index, integer, numeric, pgTable, uuid } from "drizzle-orm/pg-core";
import { providers } from "./providers";

// The numeric thresholds the broker's narrowing phase filters on. Price does
// not belong here: it feeds the score, not a filter, and lives in
// provider_pricing.
export const providerConstraints = pgTable(
	"provider_constraints",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),

		providerId: uuid("provider_id")
			.notNull()
			.references(() => providers.id),

		maxSyncWaypoints: integer("max_sync_waypoints").notNull(),

		// 0 means "no async capacity". Kept coherent with
		// supportsAsyncOperations by a cross-field rule in the contract: the
		// broker's narrowing reads both, so a true/0 pair would silently make
		// the provider ineligible for every async request.
		maxAsyncWaypoints: integer("max_async_waypoints").notNull(),

		// A percentage: 99.9 means three nines.
		sla: numeric("sla", { precision: 5, scale: 2, mode: "number" }).notNull(),
	},
	(table) => [
		index("idx_provider_constraints_provider_id").on(table.providerId),
	],
);
