import { integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

export const securityCertificates = pgTable(
	"security_certificates",
	{
		// Non-incremental: ids are assigned explicitly by the seed, never by a
		// sequence, so they stay stable across environments and re-seeds.
		id: integer("id").primaryKey(),

		// The cross-service contract, mapped to engine.SecurityCertificate by
		// the publisher. The seed lists all eleven values in the order of the
		// Go iota, but the key — not the position — is what carries meaning.
		key: text("key").notNull(),

		label: text("label").notNull(),
	},
	(table) => [uniqueIndex("security_certificates_key_unique").on(table.key)],
);
