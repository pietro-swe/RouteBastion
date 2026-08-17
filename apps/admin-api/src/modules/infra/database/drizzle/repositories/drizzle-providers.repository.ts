import type {
	CreateProviderData,
	ListProvidersParams,
	ListProvidersResult,
	ProviderAggregate,
	UpdateProviderData,
} from "@Modules/providers/@types";
import { ProvidersRepository } from "@Modules/providers/providers.repository";
import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { Injectable } from "@nestjs/common";
import type { CommunicationMethod } from "@route-bastion/contracts";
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
import { communicationMethods } from "../tables/communication-methods";
import { providerAccessMethods } from "../tables/provider-access-methods";
import { providerConstraints } from "../tables/provider-constraints";
import { providerFeatures } from "../tables/provider-features";
import { providers } from "../tables/providers";

type DrizzleTx = Parameters<
	Parameters<DrizzleService["db"]["transaction"]>[0]
>[0];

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
		page: {
			id: string;
			name: string;
			createdAt: Date;
			modifiedAt: Date | null;
			deletedAt: Date | null;
		}[],
	): Promise<ProviderAggregate[]> {
		const pageIds = page.map((provider) => provider.id);

		const [accessMethodRows, featureRows, constraintRows] = await Promise.all([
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
		]);

		const accessMethodsByProviderId =
			groupAccessMethodsByProviderId(accessMethodRows);
		const featuresByProviderId = new Map(
			featureRows.map((feature) => [feature.providerId, feature]),
		);
		const constraintsByProviderId = new Map(
			constraintRows.map((constraint) => [constraint.providerId, constraint]),
		);

		return page.map((provider) => ({
			id: provider.id,
			name: provider.name,
			accessMethods: accessMethodsByProviderId.get(provider.id) ?? [],
			supportsAsyncOperations:
				featuresByProviderId.get(provider.id)?.supportsAsyncOperations ?? false,
			maxWaypointsPerRequest:
				constraintsByProviderId.get(provider.id)?.maxWaypointsPerRequest ?? 0,
			createdAt: provider.createdAt,
			modifiedAt: provider.modifiedAt,
			deletedAt: provider.deletedAt,
		}));
	}

	async createAggregate(data: CreateProviderData): Promise<ProviderAggregate> {
		try {
			return await this.drizzle.db.transaction(async (tx) => {
				const [provider] = await tx
					.insert(providers)
					.values({ name: data.name })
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
				});

				await tx.insert(providerConstraints).values({
					providerId: provider.id,
					maxWaypointsPerRequest: data.maxWaypointsPerRequest,
				});

				return {
					id: provider.id,
					name: provider.name,
					accessMethods: insertedAccessMethods.map((accessMethod) => ({
						id: accessMethod.id,
						communicationMethodId: accessMethod.communicationMethodId,
						url: accessMethod.url,
					})),
					supportsAsyncOperations: data.supportsAsyncOperations,
					maxWaypointsPerRequest: data.maxWaypointsPerRequest,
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
					.set({ name: data.name, modifiedAt: new Date() })
					.where(eq(providers.id, id))
					.returning();

				await tx
					.update(providerFeatures)
					.set({ supportsAsyncOperations: data.supportsAsyncOperations })
					.where(eq(providerFeatures.providerId, id));

				await tx
					.update(providerConstraints)
					.set({ maxWaypointsPerRequest: data.maxWaypointsPerRequest })
					.where(eq(providerConstraints.providerId, id));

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
					accessMethods: finalAccessMethods.map((accessMethod) => ({
						id: accessMethod.id,
						communicationMethodId: accessMethod.communicationMethodId,
						url: accessMethod.url,
					})),
					supportsAsyncOperations: data.supportsAsyncOperations,
					maxWaypointsPerRequest: data.maxWaypointsPerRequest,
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

	async listCommunicationMethods(): Promise<CommunicationMethod[]> {
		return await this.drizzle.db
			.select()
			.from(communicationMethods)
			.orderBy(asc(communicationMethods.id));
	}

	private async assembleAggregate(provider: {
		id: string;
		name: string;
		createdAt: Date;
		modifiedAt: Date | null;
		deletedAt: Date | null;
	}): Promise<ProviderAggregate> {
		const [accessMethods, [features], [constraints]] = await Promise.all([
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
		]);

		return {
			id: provider.id,
			name: provider.name,
			accessMethods: accessMethods.map((accessMethod) => ({
				id: accessMethod.id,
				communicationMethodId: accessMethod.communicationMethodId,
				url: accessMethod.url,
			})),
			supportsAsyncOperations: features.supportsAsyncOperations,
			maxWaypointsPerRequest: constraints.maxWaypointsPerRequest,
			createdAt: provider.createdAt,
			modifiedAt: provider.modifiedAt,
			deletedAt: provider.deletedAt,
		};
	}
}
