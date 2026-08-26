import { VendorCatalogRepository } from "@Modules/vendor-catalog/vendor-catalog.repository";
import { Injectable } from "@nestjs/common";
import type { CatalogueRow } from "@route-bastion/contracts";
import { asc, eq, inArray, isNull } from "drizzle-orm";
import { DrizzleService } from "../drizzle.service";
import { adapters } from "../tables/adapters";
import { communicationMethods } from "../tables/communication-methods";
import { priceTypes } from "../tables/price-types";
import { providerConstraints } from "../tables/provider-constraints";
import { providerFeatures } from "../tables/provider-features";
import { providerPricing } from "../tables/provider-pricing";
import { providerSecurityCertificates } from "../tables/provider-security-certificates";
import { providers } from "../tables/providers";
import { securityCertificates } from "../tables/security-certificates";

function groupCertificateKeysByProviderId(
	rows: { providerId: string; key: string }[],
): Map<string, string[]> {
	const grouped = new Map<string, string[]>();

	for (const row of rows) {
		const list = grouped.get(row.providerId) ?? [];
		list.push(row.key);
		grouped.set(row.providerId, list);
	}

	return grouped;
}

@Injectable()
export class DrizzleVendorCatalogRepository extends VendorCatalogRepository {
	constructor(private readonly drizzle: DrizzleService) {
		super();
	}

	/**
	 * Two queries for the whole catalogue, never one per provider — the shape
	 * `batchAssembleAggregates` established.
	 *
	 * The joins are inner: `adapter_id` and `communication_method_id` are NOT
	 * NULL foreign keys on `providers`, and the three sub-rows are written in
	 * the same transaction as the provider itself, which is why
	 * `assembleAggregate` already reads them as guaranteed.
	 */
	async listCatalogue(): Promise<CatalogueRow[]> {
		const rows = await this.drizzle.db
			.select({
				id: providers.id,
				name: providers.name,
				adapterKey: adapters.key,
				communicationMethodKey: communicationMethods.key,
				connectionUrl: providers.connectionUrl,
				supportsAsyncOperations: providerFeatures.supportsAsyncOperations,
				supportsTextualAddress: providerFeatures.supportsTextualAddress,
				maxSyncWaypoints: providerConstraints.maxSyncWaypoints,
				maxAsyncWaypoints: providerConstraints.maxAsyncWaypoints,
				sla: providerConstraints.sla,
				priceTypeKey: priceTypes.key,
				price: providerPricing.price,
			})
			.from(providers)
			.innerJoin(adapters, eq(adapters.id, providers.adapterId))
			.innerJoin(
				communicationMethods,
				eq(communicationMethods.id, providers.communicationMethodId),
			)
			.innerJoin(
				providerFeatures,
				eq(providerFeatures.providerId, providers.id),
			)
			.innerJoin(
				providerConstraints,
				eq(providerConstraints.providerId, providers.id),
			)
			.innerJoin(providerPricing, eq(providerPricing.providerId, providers.id))
			.innerJoin(priceTypes, eq(priceTypes.id, providerPricing.priceTypeId))
			.where(isNull(providers.deletedAt))
			.orderBy(asc(providers.id));

		if (rows.length === 0) {
			return [];
		}

		const certificateRows = await this.drizzle.db
			.select({
				providerId: providerSecurityCertificates.providerId,
				key: securityCertificates.key,
			})
			.from(providerSecurityCertificates)
			.innerJoin(
				securityCertificates,
				eq(securityCertificates.id, providerSecurityCertificates.certificateId),
			)
			.where(
				inArray(
					providerSecurityCertificates.providerId,
					rows.map((row) => row.id),
				),
			);

		const keysByProviderId = groupCertificateKeysByProviderId(certificateRows);

		return rows.map((row) => ({
			...row,
			securityCertificateKeys: keysByProviderId.get(row.id) ?? [],
		}));
	}
}
