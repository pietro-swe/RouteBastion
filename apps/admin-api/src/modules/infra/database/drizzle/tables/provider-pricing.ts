import { sql } from "drizzle-orm";
import { index, integer, numeric, pgTable, uuid } from "drizzle-orm/pg-core";
import { priceTypes } from "./price-types";
import { providers } from "./providers";

export const providerPricing = pgTable(
	"provider_pricing",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),

		providerId: uuid("provider_id")
			.notNull()
			.references(() => providers.id),

		priceTypeId: integer("price_type_id")
			.notNull()
			.references(() => priceTypes.id),

		// mode: "number" is load-bearing. Without it drizzle hands back a
		// string, and providerOutputSchema declares z.number() — the mismatch
		// would only surface at runtime, on serialization.
		price: numeric("price", {
			precision: 12,
			scale: 6,
			mode: "number",
		}).notNull(),
	},
	(table) => [index("idx_provider_pricing_provider_id").on(table.providerId)],
);
