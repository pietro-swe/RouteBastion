import { isNull, sql } from "drizzle-orm";
import {
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { adapters } from "./adapters";

export const providers = pgTable(
	"providers",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		name: text("name").notNull(),

		// Which integration code serves this provider. Deliberately separate
		// from the id: the id identifies the record, the adapter identifies the
		// code that talks to it (AD-022).
		adapterId: integer("adapter_id")
			.notNull()
			.references(() => adapters.id),

		createdAt: timestamp("created_at").defaultNow().notNull(),
		modifiedAt: timestamp("modified_at"),
		deletedAt: timestamp("deleted_at"),
	},
	(table) => [
		index("idx_providers_active").on(table.id).where(isNull(table.deletedAt)),
		index("idx_providers_adapter_id").on(table.adapterId),
		// Partial unique index so a name freed by a soft-delete can be reused.
		uniqueIndex("providers_name_unique")
			.on(table.name)
			.where(sql`${table.deletedAt} IS NULL`),
	],
);
