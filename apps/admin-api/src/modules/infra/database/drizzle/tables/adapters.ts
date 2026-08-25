import { integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

export const adapters = pgTable(
	"adapters",
	{
		// Non-incremental: ids are assigned explicitly by the seed, never by a
		// sequence, so they stay stable across environments and re-seeds.
		id: integer("id").primaryKey(),

		// The cross-service contract. This string is what the broker consumes as
		// VendorConfig.Adapter, matching the vendorrouter.Adapter* constants
		// verbatim. The integer id above never leaves the Admin API.
		key: text("key").notNull(),

		label: text("label").notNull(),
	},
	(table) => [uniqueIndex("adapters_key_unique").on(table.key)],
);
