import { index, integer, pgTable, primaryKey, uuid } from "drizzle-orm/pg-core";
import { providers } from "./providers";
import { securityCertificates } from "./security-certificates";

// A pure join: the pair IS the row. No surrogate id and no deleted_at, which
// is why the repository reconciles it by delete-then-insert instead of the
// identity-preserving diff that provider_access_methods needs.
export const providerSecurityCertificates = pgTable(
	"provider_security_certificates",
	{
		providerId: uuid("provider_id")
			.notNull()
			.references(() => providers.id),

		certificateId: integer("certificate_id")
			.notNull()
			.references(() => securityCertificates.id),
	},
	(table) => [
		primaryKey({ columns: [table.providerId, table.certificateId] }),
		index("idx_provider_security_certificates_provider_id").on(
			table.providerId,
		),
	],
);
