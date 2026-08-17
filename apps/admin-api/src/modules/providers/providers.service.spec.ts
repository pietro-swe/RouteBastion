import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { ValidationException } from "@Shared/exceptions/validation.exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderAggregate } from "./@types";
import { ProvidersRepository } from "./providers.repository";
import { ProvidersService } from "./providers.service";

function makeCommunicationMethods() {
	return [
		{ id: 1, label: "HTTP" },
		{ id: 2, label: "Protocol Buffers" },
	];
}

function makeProvider(
	overrides: Partial<ProviderAggregate> = {},
): ProviderAggregate {
	return {
		id: "018f8c2a-0000-7000-8000-000000000000",
		name: "Acme Routing",
		accessMethods: [
			{
				id: "018f8c2a-0000-7000-8000-000000000001",
				communicationMethodId: 1,
				url: "https://routes.googleapis.com/x",
			},
		],
		supportsAsyncOperations: false,
		maxWaypointsPerRequest: 25,
		createdAt: new Date("2026-06-15T12:00:00.000Z"),
		modifiedAt: null,
		deletedAt: null,
		...overrides,
	};
}

function makeRepo(): ProvidersRepository {
	return {
		getByID: vi.fn(),
		getByName: vi.fn(),
		list: vi.fn(),
		createAggregate: vi.fn(),
		updateAggregate: vi.fn(),
		softDelete: vi.fn(),
		listCommunicationMethods: vi.fn(),
	} as unknown as ProvidersRepository;
}

const validInput = {
	name: "Acme Routing",
	accessMethods: [
		{ communicationMethodId: 1, url: "https://routes.googleapis.com/x" },
	],
	supportsAsyncOperations: false,
	maxWaypointsPerRequest: 25,
};

function makeService(repo: ProvidersRepository): ProvidersService {
	vi.mocked(repo.listCommunicationMethods).mockResolvedValue(
		makeCommunicationMethods(),
	);
	vi.mocked(repo.getByName).mockResolvedValue(null);

	return new ProvidersService(repo);
}

describe("ProvidersService.create — communicationMethodId validation", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("rejects an unknown communicationMethodId with ValidationException", async () => {
		const [error, output] = await service.create({
			...validInput,
			accessMethods: [
				{ communicationMethodId: 999, url: "https://a.example.com" },
			],
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});

	it("rejects when one of several communicationMethodIds is unknown, even if others exist", async () => {
		const [error, output] = await service.create({
			...validInput,
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
				{ communicationMethodId: 999, url: "https://b.example.com" },
			],
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});
});

describe("ProvidersService.create — name conflict", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("rejects a duplicate name found by the pre-check with AlreadyExistsException", async () => {
		vi.mocked(repo.getByName).mockResolvedValue(makeProvider());

		const [error, output] = await service.create(validInput);

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(AlreadyExistsException);
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});

	it("surfaces a repo race AlreadyExistsException as the error arm, not a crash", async () => {
		vi.mocked(repo.createAggregate).mockRejectedValue(
			new AlreadyExistsException("Provider with this name already exists"),
		);

		const [error, output] = await service.create(validInput);

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(AlreadyExistsException);
	});
});

describe("ProvidersService.create — happy path", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("creates a provider and maps dates to ISO strings with a null modifiedAt", async () => {
		vi.mocked(repo.createAggregate).mockResolvedValue(makeProvider());

		const [error, output] = await service.create(validInput);

		expect(error).toBeNull();
		expect(output).toEqual({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Acme Routing",
			accessMethods: [
				{
					id: "018f8c2a-0000-7000-8000-000000000001",
					communicationMethodId: 1,
					url: "https://routes.googleapis.com/x",
				},
			],
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
			createdAt: "2026-06-15T12:00:00.000Z",
			modifiedAt: null,
		});
	});
});
