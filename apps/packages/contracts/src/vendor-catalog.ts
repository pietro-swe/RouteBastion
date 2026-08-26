import { z } from "zod";

/**
 * The vendor catalogue wire contract (`vendorcatalog:v1`).
 *
 * The Admin API writes this envelope; the broker decodes it. Every lookup
 * crosses as its textual `key` (AD-038) — `adapter`, `connectionMethod`,
 * `priceType` and each entry of `securityCertificates` — never as the integer
 * id it carries inside the Admin API. Those ids are hand-assigned in a seed
 * migration with `ON CONFLICT DO NOTHING`, so their stability is a convention,
 * not a constraint; `adapter` has to stay textual regardless, because the
 * broker keys its client registry on it (AD-022).
 */
export const vendorEntrySchema = z.object({
	id: z.uuid(),
	name: z.string().min(1),
	adapter: z.string().min(1),
	connectionMethod: z.string().min(1),
	connectionUrl: z.string().min(1),
	supportsAsync: z.boolean(),
	supportsTextualAddress: z.boolean(),
	maxSyncWaypoints: z.int().min(0),
	maxAsyncWaypoints: z.int().min(0),
	priceType: z.string().min(1),
	price: z.number().min(0),
	sla: z.number().min(0).max(100),
	securityCertificates: z.array(z.string().min(1)),
});
export type VendorEntry = z.infer<typeof vendorEntrySchema>;

export const vendorCatalogSchema = z.object({
	version: z.literal(1),
	publishedAt: z.iso.datetime(),
	vendors: z.array(vendorEntrySchema),
});
export type VendorCatalogPayload = z.infer<typeof vendorCatalogSchema>;

/**
 * A provider as the Admin API reads it out of Postgres, with every lookup
 * already resolved to its key. Internal to the publisher: it never crosses the
 * wire — `encodeVendorCatalogue` is what turns it into the contract above.
 */
export type CatalogueRow = {
	id: string;
	name: string;
	adapterKey: string;
	communicationMethodKey: string;
	connectionUrl: string;
	supportsAsyncOperations: boolean;
	supportsTextualAddress: boolean;
	maxSyncWaypoints: number;
	maxAsyncWaypoints: number;
	sla: number;
	priceTypeKey: string;
	price: number;
	securityCertificateKeys: string[];
};

/**
 * Code-unit ordering, deliberately not `localeCompare`: the point of the
 * ordering is that two publishes of the same content serialize to the same
 * bytes (VCAT-05), and a locale-sensitive collation would make that depend on
 * where the process happens to run.
 */
function byCodeUnit(a: string, b: string): number {
	if (a < b) {
		return -1;
	}

	if (a > b) {
		return 1;
	}

	return 0;
}

function toVendorEntry(row: CatalogueRow): VendorEntry {
	return {
		id: row.id,
		name: row.name,
		adapter: row.adapterKey,
		connectionMethod: row.communicationMethodKey,
		connectionUrl: row.connectionUrl,
		supportsAsync: row.supportsAsyncOperations,
		supportsTextualAddress: row.supportsTextualAddress,
		maxSyncWaypoints: row.maxSyncWaypoints,
		maxAsyncWaypoints: row.maxAsyncWaypoints,
		priceType: row.priceTypeKey,
		price: row.price,
		sla: row.sla,
		securityCertificates: [...row.securityCertificateKeys].sort(byCodeUnit),
	};
}

/**
 * Pure and deterministic: the same rows in any order produce the same
 * `vendors` array, byte for byte, so only `publishedAt` distinguishes two
 * publishes of identical content (VCAT-04/VCAT-05). That is also what lets the
 * broker detect a changed catalogue with a byte comparison instead of a deep
 * diff (VCAT-17). The input arrays are never mutated.
 */
export function encodeVendorCatalogue(
	rows: CatalogueRow[],
	publishedAt: Date,
): VendorCatalogPayload {
	return {
		version: 1,
		publishedAt: publishedAt.toISOString(),
		vendors: [...rows]
			.sort((left, right) => byCodeUnit(left.id, right.id))
			.map(toVendorEntry),
	};
}
