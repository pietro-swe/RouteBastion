import type {
	ApiKey,
	ApiKeyByHash,
	CreateApiKeyData,
	ListApiKeysParams,
	ListApiKeysResult,
} from "@Modules/api-keys/@types";
import { ApiKeysRepository } from "@Modules/api-keys/api-keys.repository";
import { Injectable } from "@nestjs/common";
import { and, desc, eq, lt, or, type SQL } from "drizzle-orm";
import { DrizzleService } from "../drizzle.service";
import { apiKeys } from "../tables/api-keys";

@Injectable()
export class DrizzleApiKeysRepository extends ApiKeysRepository {
	constructor(private readonly drizzle: DrizzleService) {
		super();
	}

	async getByID(customerId: string, id: string): Promise<ApiKey | null> {
		const [row] = await this.drizzle.db
			.select()
			.from(apiKeys)
			.where(and(eq(apiKeys.id, id), eq(apiKeys.customerId, customerId)))
			.limit(1);

		return row ?? null;
	}

	async list(params: ListApiKeysParams): Promise<ListApiKeysResult> {
		const conditions: (SQL | undefined)[] = [
			eq(apiKeys.customerId, params.customerId),
		];

		if (params.cursor) {
			conditions.push(
				or(
					lt(apiKeys.createdAt, params.cursor.createdAt),
					and(
						eq(apiKeys.createdAt, params.cursor.createdAt),
						lt(apiKeys.id, params.cursor.id),
					),
				),
			);
		}

		const rows = await this.drizzle.db
			.select()
			.from(apiKeys)
			.where(and(...conditions))
			.orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
			.limit(params.limit + 1);

		const hasMore = rows.length > params.limit;
		const items = hasMore ? rows.slice(0, params.limit) : rows;
		const last = items.at(-1);

		const nextCursor =
			hasMore && last ? { createdAt: last.createdAt, id: last.id } : null;

		return { items, nextCursor };
	}

	async create(data: CreateApiKeyData): Promise<ApiKey> {
		const [created] = await this.drizzle.db
			.insert(apiKeys)
			.values({
				customerId: data.customerId,
				name: data.name,
				keyHash: data.keyHash,
				last4: data.last4,
			})
			.returning();

		return created;
	}

	async updateName(
		customerId: string,
		id: string,
		name: string,
	): Promise<ApiKey> {
		const [updated] = await this.drizzle.db
			.update(apiKeys)
			.set({ name, modifiedAt: new Date() })
			.where(and(eq(apiKeys.id, id), eq(apiKeys.customerId, customerId)))
			.returning();

		return updated;
	}

	async revoke(customerId: string, id: string): Promise<void> {
		await this.drizzle.db
			.update(apiKeys)
			.set({ revokedAt: new Date() })
			.where(and(eq(apiKeys.id, id), eq(apiKeys.customerId, customerId)));
	}

	async getByKeyHash(keyHash: string): Promise<ApiKeyByHash | null> {
		const [row] = await this.drizzle.db
			.select({
				id: apiKeys.id,
				customerId: apiKeys.customerId,
				revokedAt: apiKeys.revokedAt,
			})
			.from(apiKeys)
			.where(eq(apiKeys.keyHash, keyHash))
			.limit(1);

		return row ?? null;
	}

	async touchLastUsed(id: string): Promise<void> {
		await this.drizzle.db
			.update(apiKeys)
			.set({ lastUsedAt: new Date() })
			.where(eq(apiKeys.id, id));
	}
}
