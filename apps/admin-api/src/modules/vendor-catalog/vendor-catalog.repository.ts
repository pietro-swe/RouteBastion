import type { CatalogueRow } from "@route-bastion/contracts";

/**
 * The read side of the vendor-catalogue handoff.
 *
 * Deliberately a single method returning the whole live catalogue: the key the
 * publisher writes is a full snapshot, so there is no partial read to serve.
 * Every lookup comes back already resolved to its textual `key` (AD-038,
 * VCAT-20), which is what keeps the publisher free of any id-to-key mapping.
 */
export abstract class VendorCatalogRepository {
	abstract listCatalogue(): Promise<CatalogueRow[]>;
}
