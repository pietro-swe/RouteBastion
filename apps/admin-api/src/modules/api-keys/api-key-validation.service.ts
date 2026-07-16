import { Injectable } from "@nestjs/common";
import { ApiKeyTokenService } from "./api-key-token";
import { ApiKeysRepository } from "./api-keys.repository";

export enum KeyStatus {
	Active = "ACTIVE",
	Revoked = "REVOKED",
	NotFound = "NOT_FOUND",
}

export type ValidateResult = {
	status: KeyStatus;
	customerId?: string;
	apiKeyId?: string;
};

/**
 * Validates RouteBastion API keys on behalf of service-to-service callers
 * (e.g. the broker, over gRPC). Kept separate from the customer-scoped CRUD
 * ApiKeysService: this is a global lookup by hash, not customer-scoped.
 */
@Injectable()
export class ApiKeyValidationService {
	constructor(
		private readonly repository: ApiKeysRepository,
		private readonly apiKeyToken: ApiKeyTokenService,
	) {}

	async validate(token: string): Promise<ValidateResult> {
		const keyHash = this.apiKeyToken.hash(token);
		const row = await this.repository.getByKeyHash(keyHash);

		if (!row) {
			return { status: KeyStatus.NotFound };
		}

		if (row.revokedAt) {
			return { status: KeyStatus.Revoked };
		}

		return {
			status: KeyStatus.Active,
			customerId: row.customerId,
			apiKeyId: row.id,
		};
	}

	async recordUsage(apiKeyId: string): Promise<void> {
		await this.repository.touchLastUsed(apiKeyId);
	}
}
