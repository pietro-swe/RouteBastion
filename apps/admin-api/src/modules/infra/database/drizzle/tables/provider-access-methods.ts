import { sql } from "drizzle-orm";
import {
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { communicationMethods } from "./communication-methods";
import { providers } from "./providers";

export const providerAccessMethods = pgTable(
	"provider_access_methods",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),

		providerId: uuid("provider_id")
			.notNull()
			.references(() => providers.id),

		communicationMethodId: integer("communication_method_id")
			.notNull()
			.references(() => communicationMethods.id),

		url: text("url").notNull(),

		createdAt: timestamp("created_at").defaultNow().notNull(),
		modifiedAt: timestamp("modified_at", {
			mode: "date",
		})
			.default(sql`NULL`)
			.$type<Date | null>(),
		deletedAt: timestamp("deleted_at", {
			mode: "date",
		})
			.default(sql`NULL`)
			.$type<Date | null>(),
	},
	(table) => [
		index("idx_provider_access_methods_provider_id").on(table.providerId),
		index("idx_provider_access_methods_communication_method_id").on(
			table.communicationMethodId,
		),
	],
);
