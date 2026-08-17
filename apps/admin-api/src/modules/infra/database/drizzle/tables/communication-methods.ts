import { integer, pgTable, text } from "drizzle-orm/pg-core";

export const communicationMethods = pgTable("communication_methods", {
	// Non-incremental: ids are assigned explicitly by the seed, never by a
	// sequence, so they stay stable across environments and re-seeds.
	id: integer("id").primaryKey(),
	label: text("label").notNull(),
});
