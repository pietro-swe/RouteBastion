import type {
	CreateProviderData,
	ListProvidersParams,
	ListProvidersResult,
	ProviderAggregate,
	ReferenceData,
	UpdateProviderData,
} from "@Modules/providers/@types";
import { ProvidersRepository } from "@Modules/providers/providers.repository";
import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { Injectable } from "@nestjs/common";
import {
	and,
	asc,
	desc,
	eq,
	ilike,
	inArray,
	isNull,
	lt,
	or,
	type SQL,
} from "drizzle-orm";
import { DrizzleService } from "../drizzle.service";
import { adapters } from "../tables/adapters";
import { communicationMethods } from "../tables/communication-methods";
import { priceTypes } from "../tables/price-types";
import { providerAccessMethods } from "../tables/provider-access-methods";
import { providerConstraints } from "../tables/provider-constraints";
import { providerFeatures } from "../tables/provider-features";
import { providerPricing } from "../tables/provider-pricing";
import { providerSecurityCertificates } from "../tables/provider-security-certificates";
import { providers } from "../tables/providers";
import { securityCertificates } from "../tables/security-certificates";

type DrizzleTx = Parameters<
	Parameters<DrizzleService["db"]["transaction"]>[0]
>[0];

type ProviderRow = {
	id: string;
	name: string;
	adapterId: number;
	createdAt: Date;
	modifiedAt: Date | null;
	deletedAt: Date | null;
};

const UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === UNIQUE_VIOLATION
	);
}

function groupAccessMethodsByProviderId(
	rows: {
		providerId: string;
		id: string;
		communicationMethodId: number;
		url: string;
	}[],
): Map<string, ProviderAggregate["accessMethods"]> {
	const grouped = new Map<string, ProviderAggregate["accessMethods"]>();

	for (const row of rows) {
		const list = grouped.get(row.providerId) ?? [];
		list.push({
			id: row.id,
			communicationMethodId: row.communicationMethodId,
			url: row.url,
		});
		grouped.set(row.providerId, list);
	}

	return grouped;
}

function groupCertificateIdsByProviderId(
	rows: { providerId: string; certificateId: number }[],
): Map<string, number[]> {
	const grouped = new Map<string, number[]>();

	for (const row of rows) {
		const list = grouped.get(row.providerId) ?? [];
		list.push(row.certificateId);
		grouped.set(row.providerId, list);
	}

	return grouped;
}

@Injectable()
export class DrizzleProvidersRepository extends ProvidersRepository {
	constructor(private readonly drizzle: DrizzleService) {
		super();
	}

	async getByID(id: string): Promise<ProviderAggregate | null> {
		const [provider] = await this.drizzle.db
			.select()
			.from(providers)
			.where(and(eq(providers.id, id), isNull(providers.deletedAt)))
			.limit(1);

		if (!provider) {
			return null;
		}

		return this.assembleAggregate(provider);
	}

	async getByName(name: string): Promise<ProviderAggregate | null> {
		const [provider] = await this.drizzle.db
			.select()
			.from(providers)
			.where(and(eq(providers.name, name), isNull(providers.deletedAt)))
			.limit(1);

		if (!provider) {
			return null;
		}

		return this.assembleAggregate(provider);
	}

	async list(params: ListProvidersParams): Promise<ListProvidersResult> {
		const conditions: (SQL | undefined)[] = [isNull(providers.deletedAt)];

		if (params.search) {
			conditions.push(ilike(providers.name, `%${params.search}%`));
		}

		if (params.cursor) {
			conditions.push(
				or(
					lt(providers.createdAt, params.cursor.createdAt),
					and(
						eq(providers.createdAt, params.cursor.createdAt),
						lt(providers.id, params.cursor.id),
					),
				),
			);
		}

		const rows = await this.drizzle.db
			.select()
			.from(providers)
			.where(and(...conditions))
			.orderBy(desc(providers.createdAt), desc(providers.id))
			.limit(params.limit + 1);

		const hasMore = rows.length > params.limit;
		const page = hasMore ? rows.slice(0, params.limit) : rows;
		const last = page.at(-1);

		const nextCursor =
			hasMore && last ? { createdAt: last.createdAt, id: last.id } : null;

		if (page.length === 0) {
			return { items: [], nextCursor: null };
		}

		const items = await this.batchAssembleAggregates(page);

		return { items, nextCursor };
	}

	private async batchAssembleAggregates(
		page: ProviderRow[],
	): Promise<ProviderAggregate[]> {
		const pageIds = page.map((provider) => provider.id);

		// Five queries for the whole page, never one per provider.
		const [
			accessMethodRows,
			featureRows,
			constraintRows,
			pricingRows,
			certificateRows,
		] = await Promise.all([
			this.drizzle.db
				.select()
				.from(providerAccessMethods)
				.where(
					and(
						inArray(providerAccessMethods.providerId, pageIds),
						isNull(providerAccessMethods.deletedAt),
					),
				),
			this.drizzle.db
				.select()
				.from(providerFeatures)
				.where(inArray(providerFeatures.providerId, pageIds)),
			this.drizzle.db
				.select()
				.from(providerConstraints)
				.where(inArray(providerConstraints.providerId, pageIds)),
			this.drizzle.db
				.select()
				.from(providerPricing)
				.where(inArray(providerPricing.providerId, pageIds)),
			this.drizzle.db
				.select()
				.from(providerSecurityCertificates)
				.where(inArray(providerSecurityCertificates.providerId, pageIds)),
		]);

		const accessMethodsByProviderId =
			groupAccessMethodsByProviderId(accessMethodRows);
		const certificateIdsByProviderId =
			groupCertificateIdsByProviderId(certificateRows);
		const featuresByProviderId = new Map(
			featureRows.map((feature) => [feature.providerId, feature]),
		);
		const constraintsByProviderId = new Map(
			constraintRows.map((constraint) => [constraint.providerId, constraint]),
		);
		const pricingByProviderId = new Map(
			pricingRows.map((pricing) => [pricing.providerId, pricing]),
		);

		return page.map((provider) => {
			const features = featuresByProviderId.get(provider.id);
			const constraints = constraintsByProviderId.get(provider.id);
			const pricing = pricingByProviderId.get(provider.id);

			return {
				id: provider.id,
				name: provider.name,
				adapterId: provider.adapterId,
				accessMethods: accessMethodsByProviderId.get(provider.id) ?? [],
				supportsAsyncOperations: features?.supportsAsyncOperations ?? false,
				supportsTextualAddress: features?.supportsTextualAddress ?? false,
				maxSyncWaypoints: constraints?.maxSyncWaypoints ?? 0,
				maxAsyncWaypoints: constraints?.maxAsyncWaypoints ?? 0,
				sla: constraints?.sla ?? 0,
				priceTypeId: pricing?.priceTypeId ?? 0,
				price: pricing?.price ?? 0,
				securityCertificateIds:
					certificateIdsByProviderId.get(provider.id) ?? [],
				createdAt: provider.createdAt,
				modifiedAt: provider.modifiedAt,
				deletedAt: provider.deletedAt,
			};
		});
	}

	async createAggregate(data: CreateProviderData): Promise<ProviderAggregate> {
		try {
			return await this.drizzle.db.transaction(async (tx) => {
				const [provider] = await tx
					.insert(providers)
					.values({ name: data.name, adapterId: data.adapterId })
					.returning();

				const insertedAccessMethods = await tx
					.insert(providerAccessMethods)
					.values(
						data.accessMethods.map((accessMethod) => ({
							providerId: provider.id,
							communicationMethodId: accessMethod.communicationMethodId,
							url: accessMethod.url,
						})),
					)
					.returning();

				await tx.insert(providerFeatures).values({
					providerId: provider.id,
					supportsAsyncOperations: data.supportsAsyncOperations,
					supportsTextualAddress: data.supportsTextualAddress,
				});

				await tx.insert(providerConstraints).values({
					providerId: provider.id,
					maxSyncWaypoints: data.maxSyncWaypoints,
					maxAsyncWaypoints: data.maxAsyncWaypoints,
					sla: data.sla,
				});

				await tx.insert(providerPricing).values({
					providerId: provider.id,
					priceTypeId: data.priceTypeId,
					price: data.price,
				});

				await this.replaceCertificates(
					tx,
					provider.id,
					data.securityCertificateIds,
				);

				return {
					id: provider.id,
					name: provider.name,
					adapterId: provider.adapterId,
					accessMethods: insertedAccessMethods.map((accessMethod) => ({
						id: accessMethod.id,
						communicationMethodId: accessMethod.communicationMethodId,
						url: accessMethod.url,
					})),
					supportsAsyncOperations: data.supportsAsyncOperations,
					supportsTextualAddress: data.supportsTextualAddress,
					maxSyncWaypoints: data.maxSyncWaypoints,
					maxAsyncWaypoints: data.maxAsyncWaypoints,
					sla: data.sla,
					priceTypeId: data.priceTypeId,
					price: data.price,
					securityCertificateIds: data.securityCertificateIds,
					createdAt: provider.createdAt,
					modifiedAt: provider.modifiedAt,
					deletedAt: provider.deletedAt,
				};
			});
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new AlreadyExistsException(
					"Provider with this name already exists",
				);
			}

			throw error;
		}
	}

	async updateAggregate(
		id: string,
		data: UpdateProviderData,
	): Promise<ProviderAggregate> {
		try {
			return await this.drizzle.db.transaction(async (tx) => {
				const [provider] = await tx
					.update(providers)
					.set({
						name: data.name,
						adapterId: data.adapterId,
						modifiedAt: new Date(),
					})
					.where(eq(providers.id, id))
					.returning();

				await tx
					.update(providerFeatures)
					.set({
						supportsAsyncOperations: data.supportsAsyncOperations,
						supportsTextualAddress: data.supportsTextualAddress,
					})
					.where(eq(providerFeatures.providerId, id));

				await tx
					.update(providerConstraints)
					.set({
						maxSyncWaypoints: data.maxSyncWaypoints,
						maxAsyncWaypoints: data.maxAsyncWaypoints,
						sla: data.sla,
					})
					.where(eq(providerConstraints.providerId, id));

				await tx
					.update(providerPricing)
					.set({ priceTypeId: data.priceTypeId, price: data.price })
					.where(eq(providerPricing.providerId, id));

				await this.replaceCertificates(tx, id, data.securityCertificateIds);
				await this.diffAccessMethods(tx, id, data.accessMethods);

				const finalAccessMethods = await tx
					.select()
					.from(providerAccessMethods)
					.where(
						and(
							eq(providerAccessMethods.providerId, id),
							isNull(providerAccessMethods.deletedAt),
						),
					);

				return {
					id: provider.id,
					name: provider.name,
					adapterId: provider.adapterId,
					accessMethods: finalAccessMethods.map((accessMethod) => ({
						id: accessMethod.id,
						communicationMethodId: accessMethod.communicationMethodId,
						url: accessMethod.url,
					})),
					supportsAsyncOperations: data.supportsAsyncOperations,
					supportsTextualAddress: data.supportsTextualAddress,
					maxSyncWaypoints: data.maxSyncWaypoints,
					maxAsyncWaypoints: data.maxAsyncWaypoints,
					sla: data.sla,
					priceTypeId: data.priceTypeId,
					price: data.price,
					securityCertificateIds: data.securityCertificateIds,
					createdAt: provider.createdAt,
					modifiedAt: provider.modifiedAt,
					deletedAt: provider.deletedAt,
				};
			});
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new AlreadyExistsException(
					"Provider with this name already exists",
				);
			}

			throw error;
		}
	}

	/**
	 * Wipe and re-insert, deliberately unlike diffAccessMethods below.
	 *
	 * A certificate link has no surrogate id and no soft-delete: the
	 * (provider_id, certificate_id) pair IS the row, and it carries nothing
	 * else. There is no identity to preserve, so a diff would be more code
	 * doing exactly the same thing.
	 */
	private async replaceCertificates(
		tx: DrizzleTx,
		providerId: string,
		certificateIds: number[],
	): Promise<void> {
		await tx
			.delete(providerSecurityCertificates)
			.where(eq(providerSecurityCertificates.providerId, providerId));

		if (certificateIds.length === 0) {
			return;
		}

		await tx.insert(providerSecurityCertificates).values(
			certificateIds.map((certificateId) => ({
				providerId,
				certificateId,
			})),
		);
	}

	private async diffAccessMethods(
		tx: DrizzleTx,
		providerId: string,
		payload: UpdateProviderData["accessMethods"],
	): Promise<void> {
		const existingActive = await tx
			.select({ id: providerAccessMethods.id })
			.from(providerAccessMethods)
			.where(
				and(
					eq(providerAccessMethods.providerId, providerId),
					isNull(providerAccessMethods.deletedAt),
				),
			);

		const payloadIds = new Set(
			payload.filter((accessMethod) => accessMethod.id).map((a) => a.id),
		);
		const absent = existingActive.filter((row) => !payloadIds.has(row.id));

		await this.softDeleteAbsentAccessMethods(tx, providerId, absent);
		await this.applyAccessMethodUpsert(tx, providerId, payload);
	}

	private async softDeleteAbsentAccessMethods(
		tx: DrizzleTx,
		providerId: string,
		absent: { id: string }[],
	): Promise<void> {
		for (const existing of absent) {
			// biome-ignore lint/performance/noAwaitInLoops: statements share one transaction connection (tx) — must run sequentially
			await tx
				.update(providerAccessMethods)
				.set({ deletedAt: new Date() })
				.where(
					and(
						eq(providerAccessMethods.id, existing.id),
						eq(providerAccessMethods.providerId, providerId),
					),
				);
		}
	}

	private async applyAccessMethodUpsert(
		tx: DrizzleTx,
		providerId: string,
		payload: UpdateProviderData["accessMethods"],
	): Promise<void> {
		for (const accessMethod of payload) {
			if (!accessMethod.id) {
				continue;
			}

			// biome-ignore lint/performance/noAwaitInLoops: statements share one transaction connection (tx) — must run sequentially
			await tx
				.update(providerAccessMethods)
				.set({
					communicationMethodId: accessMethod.communicationMethodId,
					url: accessMethod.url,
					modifiedAt: new Date(),
				})
				.where(
					and(
						eq(providerAccessMethods.id, accessMethod.id),
						eq(providerAccessMethods.providerId, providerId),
					),
				);
		}

		const toInsert = payload.filter((accessMethod) => !accessMethod.id);

		if (toInsert.length > 0) {
			await tx.insert(providerAccessMethods).values(
				toInsert.map((accessMethod) => ({
					providerId,
					communicationMethodId: accessMethod.communicationMethodId,
					url: accessMethod.url,
				})),
			);
		}
	}

	async softDelete(id: string): Promise<void> {
		await this.drizzle.db
			.update(providers)
			.set({ deletedAt: new Date() })
			.where(eq(providers.id, id));
	}

	async listReferenceData(): Promise<ReferenceData> {
		const [
			communicationMethodRows,
			adapterRows,
			priceTypeRows,
			certificateRows,
		] = await Promise.all([
			this.drizzle.db
				.select()
				.from(communicationMethods)
				.orderBy(asc(communicationMethods.id)),
			this.drizzle.db.select().from(adapters).orderBy(asc(adapters.id)),
			this.drizzle.db.select().from(priceTypes).orderBy(asc(priceTypes.id)),
			this.drizzle.db
				.select()
				.from(securityCertificates)
				.orderBy(asc(securityCertificates.id)),
		]);

		return {
			communicationMethods: communicationMethodRows,
			adapters: adapterRows,
			priceTypes: priceTypeRows,
			securityCertificates: certificateRows,
		};
	}

	private async assembleAggregate(
		provider: ProviderRow,
	): Promise<ProviderAggregate> {
		const [accessMethods, [features], [constraints], [pricing], certificates] =
			await Promise.all([
				this.drizzle.db
					.select()
					.from(providerAccessMethods)
					.where(
						and(
							eq(providerAccessMethods.providerId, provider.id),
							isNull(providerAccessMethods.deletedAt),
						),
					),
				this.drizzle.db
					.select()
					.from(providerFeatures)
					.where(eq(providerFeatures.providerId, provider.id))
					.limit(1),
				this.drizzle.db
					.select()
					.from(providerConstraints)
					.where(eq(providerConstraints.providerId, provider.id))
					.limit(1),
				this.drizzle.db
					.select()
					.from(providerPricing)
					.where(eq(providerPricing.providerId, provider.id))
					.limit(1),
				this.drizzle.db
					.select()
					.from(providerSecurityCertificates)
					.where(eq(providerSecurityCertificates.providerId, provider.id)),
			]);

		return {
			id: provider.id,
			name: provider.name,
			adapterId: provider.adapterId,
			accessMethods: accessMethods.map((accessMethod) => ({
				id: accessMethod.id,
				communicationMethodId: accessMethod.communicationMethodId,
				url: accessMethod.url,
			})),
			supportsAsyncOperations: features.supportsAsyncOperations,
			supportsTextualAddress: features.supportsTextualAddress,
			maxSyncWaypoints: constraints.maxSyncWaypoints,
			maxAsyncWaypoints: constraints.maxAsyncWaypoints,
			sla: constraints.sla,
			priceTypeId: pricing.priceTypeId,
			price: pricing.price,
			securityCertificateIds: certificates.map(
				(certificate) => certificate.certificateId,
			),
			createdAt: provider.createdAt,
			modifiedAt: provider.modifiedAt,
			deletedAt: provider.deletedAt,
		};
	}
}
