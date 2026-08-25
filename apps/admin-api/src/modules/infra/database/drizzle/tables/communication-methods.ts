import { integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

export const communicationMethods = pgTable(
	"communication_methods",
	{
		// Non-incremental: ids are assigned explicitly by the seed, never by a
		// sequence, so they stay stable across environments and re-seeds.
		id: integer("id").primaryKey(),

		// The cross-service contract, mapped to engine.ConnectionMethod by the
		// publisher. Id 1/2 happen to equal Http/ProtocolBuffers, but that is a
		// coincidence and NOT a convention — the sibling lookups cannot repeat
		// it, since their Go counterparts start their iota at 0.
		key: text("key").notNull(),

		label: text("label").notNull(),
	},
	(table) => [uniqueIndex("communication_methods_key_unique").on(table.key)],
);
