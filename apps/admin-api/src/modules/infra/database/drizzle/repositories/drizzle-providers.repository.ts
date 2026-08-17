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

const UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === UNIQUE_VIOLATION
	);
}

@Injectable()
export class DrizzleProvidersRepository extends ProvidersRepository {
	constructor(private readonly drizzle: DrizzleService) {
		super();
	}

	getByID(_id: string): Promise<ProviderAggregate | null> {
		throw new Error("not implemented");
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

		const accessMethodsByProviderId = new Map<
			string,
			ProviderAggregate["accessMethods"]
		>();
		for (const accessMethod of accessMethodRows) {
			const list = accessMethodsByProviderId.get(accessMethod.providerId) ?? [];
			list.push({
				id: accessMethod.id,
				communicationMethodId: accessMethod.communicationMethodId,
				url: accessMethod.url,
			});
			accessMethodsByProviderId.set(accessMethod.providerId, list);
		}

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

	updateAggregate(
		_id: string,
		_data: UpdateProviderData,
	): Promise<ProviderAggregate> {
		throw new Error("not implemented");
	}

	softDelete(_id: string): Promise<void> {
		throw new Error("not implemented");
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
