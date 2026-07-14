import { CustomersRepository } from "@Modules/customers/customers.repository";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKey } from "./@types";
import type { ApiKeyTokenService } from "./api-key-token";
import { ApiKeysRepository } from "./api-keys.repository";
import { ApiKeysService } from "./api-keys.service";

function makeApiKeyToken(): ApiKeyTokenService {
	return {
		generate: () => ({
			token: "rb_secret-token",
			keyHash: "sha256hash",
			last4: "oken",
		}),
	} as unknown as ApiKeyTokenService;
}

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";
const KEY_ID = "018f8c2a-0000-7000-8000-0000000000a0";

function makeApiKey(overrides: Partial<ApiKey> = {}): ApiKey {
	return {
		id: KEY_ID,
		customerId: CUSTOMER_ID,
		name: "Produção",
		last4: "oken",
		keyHash: "sha256hash",
		revokedAt: null,
		lastUsedAt: null,
		createdAt: new Date("2026-06-18T12:00:00.000Z"),
		modifiedAt: null,
		...overrides,
	};
}

function makeRepo(): ApiKeysRepository {
	return {
		getByID: vi.fn(),
		list: vi.fn(),
		create: vi.fn(),
		updateName: vi.fn(),
		revoke: vi.fn(),
	} as unknown as ApiKeysRepository;
}

function makeCustomers(exists = true): CustomersRepository {
	return {
		getByID: vi
			.fn()
			.mockResolvedValue(
				exists ? { id: CUSTOMER_ID, name: "Acme Ltda" } : null,
			),
	} as unknown as CustomersRepository;
}

describe("ApiKeysService.create", () => {
	let repo: ApiKeysRepository;

	beforeEach(() => {
		repo = makeRepo();
	});

	it("returns NotFoundException when the customer does not exist", async () => {
		const service = new ApiKeysService(
			repo,
			makeCustomers(false),
			makeApiKeyToken(),
		);

		const [error, output] = await service.create(CUSTOMER_ID, { name: "CI" });

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(NotFoundException);
		expect(repo.create).not.toHaveBeenCalled();
	});

	it("generates a key and returns the one-time secret", async () => {
		vi.mocked(repo.create).mockResolvedValue(makeApiKey({ name: "CI" }));
		const service = new ApiKeysService(
			repo,
			makeCustomers(),
			makeApiKeyToken(),
		);

		const [error, output] = await service.create(CUSTOMER_ID, { name: "CI" });

		expect(error).toBeNull();
		expect(repo.create).toHaveBeenCalledWith({
			customerId: CUSTOMER_ID,
			name: "CI",
			keyHash: "sha256hash",
			last4: "oken",
		});
		expect(output).toEqual({
			id: KEY_ID,
			name: "CI",
			last4: "oken",
			secret: "rb_secret-token",
			createdAt: "2026-06-18T12:00:00.000Z",
		});
	});
});

describe("ApiKeysService.list", () => {
	it("returns NotFoundException when the customer is missing", async () => {
		const service = new ApiKeysService(
			makeRepo(),
			makeCustomers(false),
			makeApiKeyToken(),
		);

		const [error] = await service.list(CUSTOMER_ID, {});

		expect(error).toBeInstanceOf(NotFoundException);
	});

	it("returns the customer envelope and derives status", async () => {
		const repo = makeRepo();
		vi.mocked(repo.list).mockResolvedValue({
			items: [makeApiKey({ revokedAt: new Date("2026-06-18T13:00:00.000Z") })],
			nextCursor: null,
		});
		const service = new ApiKeysService(
			repo,
			makeCustomers(),
			makeApiKeyToken(),
		);

		const [error, output] = await service.list(CUSTOMER_ID, {});

		expect(error).toBeNull();
		expect(output?.customer).toEqual({ id: CUSTOMER_ID, name: "Acme Ltda" });
		expect(output?.items[0].status).toBe("revoked");
		expect(output?.items[0].revokedAt).toBe("2026-06-18T13:00:00.000Z");
	});
});

describe("ApiKeysService.update", () => {
	it("returns NotFoundException when the key does not exist", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByID).mockResolvedValue(null);
		const service = new ApiKeysService(
			repo,
			makeCustomers(),
			makeApiKeyToken(),
		);

		const [error] = await service.update(CUSTOMER_ID, KEY_ID, { name: "Novo" });

		expect(error).toBeInstanceOf(NotFoundException);
		expect(repo.updateName).not.toHaveBeenCalled();
	});

	it("renames an existing key", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByID).mockResolvedValue(makeApiKey());
		vi.mocked(repo.updateName).mockResolvedValue(
			makeApiKey({
				name: "Novo",
				modifiedAt: new Date("2026-06-18T14:00:00.000Z"),
			}),
		);
		const service = new ApiKeysService(
			repo,
			makeCustomers(),
			makeApiKeyToken(),
		);

		const [error, output] = await service.update(CUSTOMER_ID, KEY_ID, {
			name: "Novo",
		});

		expect(error).toBeNull();
		expect(repo.updateName).toHaveBeenCalledWith(CUSTOMER_ID, KEY_ID, "Novo");
		expect(output?.name).toBe("Novo");
	});
});

describe("ApiKeysService.revoke", () => {
	it("returns NotFoundException when the key is already revoked", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByID).mockResolvedValue(
			makeApiKey({ revokedAt: new Date("2026-06-18T13:00:00.000Z") }),
		);
		const service = new ApiKeysService(
			repo,
			makeCustomers(),
			makeApiKeyToken(),
		);

		const [error] = await service.revoke(CUSTOMER_ID, KEY_ID);

		expect(error).toBeInstanceOf(NotFoundException);
		expect(repo.revoke).not.toHaveBeenCalled();
	});

	it("revokes an active key", async () => {
		const repo = makeRepo();
		vi.mocked(repo.getByID).mockResolvedValue(makeApiKey());
		const service = new ApiKeysService(
			repo,
			makeCustomers(),
			makeApiKeyToken(),
		);

		const [error, value] = await service.revoke(CUSTOMER_ID, KEY_ID);

		expect(error).toBeNull();
		expect(value).toBeNull();
		expect(repo.revoke).toHaveBeenCalledWith(CUSTOMER_ID, KEY_ID);
	});
});
