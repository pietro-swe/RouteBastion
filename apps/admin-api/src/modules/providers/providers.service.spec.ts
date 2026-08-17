import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { ValidationException } from "@Shared/exceptions/validation.exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderAggregate } from "./@types";
import { encodeCursor } from "./cursor";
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

describe("ProvidersService.list", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("asks the repository for 10 items and forwards the search term", async () => {
		vi.mocked(repo.list).mockResolvedValue({ items: [], nextCursor: null });

		const output = await service.list({ search: "acme" });

		expect(repo.list).toHaveBeenCalledWith({
			limit: 10,
			search: "acme",
			cursor: undefined,
		});
		expect(output).toEqual({ items: [], nextCursor: null });
	});

	it("decodes the incoming cursor and encodes the next cursor", async () => {
		const next = {
			createdAt: new Date("2026-06-10T00:00:00.000Z"),
			id: "018f8c2a-0000-7000-8000-000000000111",
		};
		vi.mocked(repo.list).mockResolvedValue({
			items: [makeProvider()],
			nextCursor: next,
		});

		const incoming = encodeCursor({
			createdAt: new Date("2026-06-15T12:00:00.000Z"),
			id: "018f8c2a-0000-7000-8000-000000000000",
		});

		const output = await service.list({ cursor: incoming });

		expect(vi.mocked(repo.list).mock.calls[0][0].cursor).toEqual({
			createdAt: new Date("2026-06-15T12:00:00.000Z"),
			id: "018f8c2a-0000-7000-8000-000000000000",
		});
		expect(output.items).toHaveLength(1);
		expect(output.nextCursor).toBe(encodeCursor(next));
	});

	it("treats a corrupt cursor as the first page instead of erroring", async () => {
		vi.mocked(repo.list).mockResolvedValue({ items: [], nextCursor: null });

		await service.list({ cursor: "!!!not-base64-json!!!" });

		expect(vi.mocked(repo.list).mock.calls[0][0].cursor).toBeUndefined();
	});
});

const updateId = "018f8c2a-0000-7000-8000-000000000000";

describe("ProvidersService.update — existence & communicationMethodId", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());
	});

	it("returns NotFoundException when the provider does not exist", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(null);

		const [error, output] = await service.update(updateId, validInput);

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(NotFoundException);
		expect(repo.updateAggregate).not.toHaveBeenCalled();
	});

	it("rejects an unknown communicationMethodId with ValidationException", async () => {
		const [error, output] = await service.update(updateId, {
			...validInput,
			accessMethods: [
				{ communicationMethodId: 999, url: "https://a.example.com" },
			],
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(repo.updateAggregate).not.toHaveBeenCalled();
	});
});

describe("ProvidersService.update — name conflict", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());
	});

	it("returns AlreadyExistsException when the new name belongs to a different active provider", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(
			makeProvider({ name: "Old Name" }),
		);
		vi.mocked(repo.getByName).mockResolvedValue(
			makeProvider({ id: "another-id", name: "Acme Routing" }),
		);

		const [error] = await service.update(updateId, validInput);

		expect(error).toBeInstanceOf(AlreadyExistsException);
		expect(repo.updateAggregate).not.toHaveBeenCalled();
	});

	it("skips the duplicate-name check when the name is unchanged (self-rename is legal)", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(
			makeProvider({ id: updateId, name: validInput.name }),
		);
		vi.mocked(repo.updateAggregate).mockResolvedValue(makeProvider());

		const [error] = await service.update(updateId, validInput);

		expect(error).toBeNull();
		expect(repo.getByName).not.toHaveBeenCalled();
	});

	it("surfaces a repo race AlreadyExistsException as the error arm, not a crash", async () => {
		vi.mocked(repo.updateAggregate).mockRejectedValue(
			new AlreadyExistsException("Provider with this name already exists"),
		);

		const [error, output] = await service.update(updateId, validInput);

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(AlreadyExistsException);
	});
});

describe("ProvidersService.delete", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;
	const id = "018f8c2a-0000-7000-8000-000000000000";

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("returns NotFoundException for a missing provider", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(null);

		const [error] = await service.delete(id);

		expect(error).toBeInstanceOf(NotFoundException);
		expect(repo.softDelete).not.toHaveBeenCalled();
	});

	it("soft-deletes an existing provider", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());

		const [error, value] = await service.delete(id);

		expect(error).toBeNull();
		expect(value).toBeNull();
		expect(repo.softDelete).toHaveBeenCalledWith(id);
	});
});
