import { CustomersRepository } from "@Modules/customers/customers.repository";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import type {
	ApiKey as ApiKeyOutputDto,
	CreatedApiKey,
	ListApiKeysOutput,
	ListApiKeysQuery,
} from "@route-bastion/contracts";
import type { ApiKey } from "./@types";
import { ApiKeyTokenService } from "./api-key-token";
import { ApiKeysRepository } from "./api-keys.repository";
import { decodeCursor, encodeCursor } from "./cursor";
import { CreateApiKeyInput } from "./inputs/create";
import { UpdateApiKeyInput } from "./inputs/update";

@Injectable()
export class ApiKeysService {
	constructor(
		private readonly repository: ApiKeysRepository,
		private readonly customers: CustomersRepository,
		private readonly apiKeyToken: ApiKeyTokenService,
	) {}

	async create(
		customerId: string,
		input: CreateApiKeyInput,
	): Promise<Result<NotFoundException, CreatedApiKey>> {
		const customer = await this.customers.getByID(customerId);

		if (!customer) {
			return [new NotFoundException("Customer not found"), null];
		}

		const { token, keyHash, last4 } = this.apiKeyToken.generate();

		const created = await this.repository.create({
			customerId,
			name: input.name,
			keyHash,
			last4,
		});

		return [
			null,
			{
				id: created.id,
				name: created.name,
				last4: created.last4,
				secret: token,
				createdAt: created.createdAt.toISOString(),
			},
		];
	}

	async list(
		customerId: string,
		query: ListApiKeysQuery,
	): Promise<Result<NotFoundException, ListApiKeysOutput>> {
		const customer = await this.customers.getByID(customerId);

		if (!customer) {
			return [new NotFoundException("Customer not found"), null];
		}

		const cursor = query.cursor ? decodeCursor(query.cursor) : null;

		const result = await this.repository.list({
			customerId,
			limit: 10,
			cursor: cursor ?? undefined,
		});

		return [
			null,
			{
				customer: { id: customer.id, name: customer.name },
				items: result.items.map(toOutput),
				nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
			},
		];
	}

	async update(
		customerId: string,
		id: string,
		input: UpdateApiKeyInput,
	): Promise<Result<NotFoundException, ApiKeyOutputDto>> {
		const customer = await this.customers.getByID(customerId);

		if (!customer) {
			return [new NotFoundException("Customer not found"), null];
		}

		const existing = await this.repository.getByID(customerId, id);

		if (!existing) {
			return [new NotFoundException("API key not found"), null];
		}

		const updated = await this.repository.updateName(
			customerId,
			id,
			input.name,
		);

		return [null, toOutput(updated)];
	}

	async revoke(
		customerId: string,
		id: string,
	): Promise<Result<NotFoundException, null>> {
		const customer = await this.customers.getByID(customerId);

		if (!customer) {
			return [new NotFoundException("Customer not found"), null];
		}

		const existing = await this.repository.getByID(customerId, id);

		if (!existing || existing.revokedAt) {
			return [new NotFoundException("API key not found"), null];
		}

		await this.repository.revoke(customerId, id);

		return [null, null];
	}
}

function toOutput(apiKey: ApiKey): ApiKeyOutputDto {
	return {
		id: apiKey.id,
		name: apiKey.name,
		last4: apiKey.last4,
		status: apiKey.revokedAt ? "revoked" : "active",
		lastUsedAt: apiKey.lastUsedAt?.toISOString() ?? null,
		revokedAt: apiKey.revokedAt?.toISOString() ?? null,
		createdAt: apiKey.createdAt.toISOString(),
	};
}
