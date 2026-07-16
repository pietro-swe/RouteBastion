import { describe, expect, it, vi } from "vitest";
import type { ApiKeyByHash } from "./@types";
import type { ApiKeyTokenService } from "./api-key-token";
import {
	ApiKeyValidationService,
	KeyStatus,
} from "./api-key-validation.service";
import { ApiKeysRepository } from "./api-keys.repository";

const HASH = "sha256hash";
const TOKEN = "rb_secret-token";
const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";
const KEY_ID = "018f8c2a-0000-7000-8000-0000000000a0";

function makeApiKeyToken(): ApiKeyTokenService {
	return {
		hash: vi.fn().mockReturnValue(HASH),
	} as unknown as ApiKeyTokenService;
}

function makeRepo(): ApiKeysRepository {
	return {
		getByID: vi.fn(),
		list: vi.fn(),
		create: vi.fn(),
		updateName: vi.fn(),
		revoke: vi.fn(),
		getByKeyHash: vi.fn(),
		touchLastUsed: vi.fn(),
	} as unknown as ApiKeysRepository;
}

function makeRow(overrides: Partial<ApiKeyByHash> = {}): ApiKeyByHash {
	return {
		id: KEY_ID,
		customerId: CUSTOMER_ID,
		revokedAt: null,
		...overrides,
	};
}

describe("ApiKeyValidationService.validate", () => {
	it("returns NOT_FOUND when no row matches the hash", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByKeyHash).mockResolvedValue(null);
		const service = new ApiKeyValidationService(repo, makeApiKeyToken());

		const result = await service.validate(TOKEN);

		expect(repo.getByKeyHash).toHaveBeenCalledWith(HASH);
		expect(result).toEqual({ status: KeyStatus.NotFound });
	});

	it("returns REVOKED (never ACTIVE) when the matched row has a revokedAt", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByKeyHash).mockResolvedValue(
			makeRow({ revokedAt: new Date("2026-07-01T00:00:00.000Z") }),
		);
		const service = new ApiKeyValidationService(repo, makeApiKeyToken());

		const result = await service.validate(TOKEN);

		expect(result.status).toBe(KeyStatus.Revoked);
		expect(result.status).not.toBe(KeyStatus.Active);
	});

	it("returns ACTIVE with customerId/apiKeyId when the row is not revoked", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByKeyHash).mockResolvedValue(makeRow());
		const service = new ApiKeyValidationService(repo, makeApiKeyToken());

		const result = await service.validate(TOKEN);

		expect(result).toEqual({
			status: KeyStatus.Active,
			customerId: CUSTOMER_ID,
			apiKeyId: KEY_ID,
		});
	});
});

describe("ApiKeyValidationService.recordUsage", () => {
	it("delegates to repository.touchLastUsed with the given apiKeyId", async () => {
		const repo = makeRepo();
		const service = new ApiKeyValidationService(repo, makeApiKeyToken());

		await service.recordUsage(KEY_ID);

		expect(repo.touchLastUsed).toHaveBeenCalledWith(KEY_ID);
	});
});
