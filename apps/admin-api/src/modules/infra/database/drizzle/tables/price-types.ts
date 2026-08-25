import { integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

export const priceTypes = pgTable(
	"price_types",
	{
		// Non-incremental: ids are assigned explicitly by the seed, never by a
		// sequence, so they stay stable across environments and re-seeds.
		id: integer("id").primaryKey(),

		// The cross-service contract, mapped to engine.PriceType by the
		// publisher. Deliberately NOT the numeric id: engine.PriceType starts
		// its iota at 0 and this column is constrained to positive ids.
		key: text("key").notNull(),

		label: text("label").notNull(),
	},
	(table) => [uniqueIndex("price_types_key_unique").on(table.key)],
);
