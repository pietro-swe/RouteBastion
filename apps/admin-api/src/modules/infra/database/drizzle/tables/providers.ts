import { isNull, sql } from "drizzle-orm";
import {
	index,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

export const providers = pgTable(
	"providers",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		name: text("name").notNull(),

		createdAt: timestamp("created_at").defaultNow().notNull(),
		modifiedAt: timestamp("modified_at"),
		deletedAt: timestamp("deleted_at"),
	},
	(table) => [
		index("idx_providers_active").on(table.id).where(isNull(table.deletedAt)),
		// Partial unique index so a name freed by a soft-delete can be reused.
		uniqueIndex("providers_name_unique")
			.on(table.name)
			.where(sql`${table.deletedAt} IS NULL`),
	],
);
