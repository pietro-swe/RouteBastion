import type { VendorCatalogPublisher } from "@Modules/vendor-catalog/vendor-catalog.publisher";
import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { ValidationException } from "@Shared/exceptions/validation.exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderAggregate } from "./@types";
import { encodeCursor } from "./cursor";
import { ProvidersRepository } from "./providers.repository";
import { ProvidersService } from "./providers.service";

function makeReferenceData() {
	return {
		communicationMethods: [
			{ id: 1, key: "HTTP", label: "HTTP" },
			{ id: 2, key: "PROTOCOL_BUFFERS", label: "Protocol Buffers" },
		],
		adapters: [
			{
				id: 1,
				key: "google-fleet-routing",
				label: "Google Cloud Fleet Routing",
			},
			{ id: 2, key: "google-routes", label: "Google Maps Routes" },
		],
		priceTypes: [
			{ id: 1, key: "PER_REQUEST", label: "Por requisição" },
			{ id: 2, key: "PER_WAYPOINT", label: "Por waypoint" },
		],
		securityCertificates: [
			{ id: 1, key: "ISO_IEC_27001", label: "ISO/IEC 27001" },
			{ id: 5, key: "SOC2", label: "SOC 2" },
		],
	};
}

function makeProvider(
	overrides: Partial<ProviderAggregate> = {},
): ProviderAggregate {
	return {
		id: "018f8c2a-0000-7000-8000-000000000000",
		name: "Acme Routing",
		adapterId: 2,
		communicationMethodId: 1,
		connectionUrl: "https://routes.googleapis.com/x",
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeId: 2,
		price: 0.005,
		securityCertificateIds: [1, 5],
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
		listReferenceData: vi.fn(),
	} as unknown as ProvidersRepository;
}

const validInput = {
	name: "Acme Routing",
	adapterId: 2,
	communicationMethodId: 1,
	connectionUrl: "https://routes.googleapis.com/x",
	supportsAsyncOperations: false,
	supportsTextualAddress: true,
	maxSyncWaypoints: 25,
	maxAsyncWaypoints: 0,
	sla: 99.9,
	priceTypeId: 2,
	price: 0.005,
	securityCertificateIds: [1, 5],
};

/**
 * The publisher the service under test was handed by the last `makeService`.
 * A no-op fake: publishing is fire-and-forget and best-effort, so the service
 * has nothing to await and nothing to handle — only the decision of *whether*
 * to call it belongs here (VCAT-02).
 */
let publisher: { publishInBackground: ReturnType<typeof vi.fn> };

function makeService(repo: ProvidersRepository): ProvidersService {
	vi.mocked(repo.listReferenceData).mockResolvedValue(makeReferenceData());
	vi.mocked(repo.getByName).mockResolvedValue(null);

	publisher = { publishInBackground: vi.fn() };

	return new ProvidersService(
		repo,
		publisher as unknown as VendorCatalogPublisher,
	);
}

describe("ProvidersService.create — lookup reference validation", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("rejects an unknown communicationMethodId, naming it", async () => {
		const [error, output] = await service.create({
			...validInput,
			communicationMethodId: 999,
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(error?.message).toContain("communicationMethodId: 999");
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});

	it("rejects an unknown adapterId, naming it", async () => {
		const [error, output] = await service.create({
			...validInput,
			adapterId: 999,
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(error?.message).toContain("adapterId: 999");
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});

	it("rejects an unknown priceTypeId, naming it", async () => {
		const [error, output] = await service.create({
			...validInput,
			priceTypeId: 999,
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(error?.message).toContain("priceTypeId: 999");
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});

	it("rejects an unknown securityCertificateId even alongside known ones", async () => {
		const [error, output] = await service.create({
			...validInput,
			securityCertificateIds: [1, 999],
		});

		expect(output).toBeNull();
		expect(error).toBeInstanceOf(ValidationException);
		expect(error?.message).toContain("securityCertificateId: 999");
		expect(repo.createAggregate).not.toHaveBeenCalled();
	});

	it("accepts an empty certificate list", async () => {
		vi.mocked(repo.createAggregate).mockResolvedValue(
			makeProvider({ securityCertificateIds: [] }),
		);

		const [error] = await service.create({
			...validInput,
			securityCertificateIds: [],
		});

		expect(error).toBeNull();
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

	// Asserting the argument, not only the mapped output: a field dropped on
	// the way to the repository would otherwise still round-trip through the
	// mock's return value and look fine.
	it("hands the repository every configuration field", async () => {
		vi.mocked(repo.createAggregate).mockResolvedValue(makeProvider());

		await service.create(validInput);

		expect(repo.createAggregate).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "Acme Routing",
				adapterId: 2,
				communicationMethodId: 1,
				connectionUrl: "https://routes.googleapis.com/x",
				supportsAsyncOperations: false,
				supportsTextualAddress: true,
				maxSyncWaypoints: 25,
				maxAsyncWaypoints: 0,
				sla: 99.9,
				priceTypeId: 2,
				price: 0.005,
				securityCertificateIds: [1, 5],
			}),
		);
	});

	it("creates a provider and maps dates to ISO strings with a null modifiedAt", async () => {
		vi.mocked(repo.createAggregate).mockResolvedValue(makeProvider());

		const [error, output] = await service.create(validInput);

		expect(error).toBeNull();
		expect(output).toEqual({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Acme Routing",
			adapterId: 2,
			communicationMethodId: 1,
			connectionUrl: "https://routes.googleapis.com/x",
			supportsAsyncOperations: false,
			supportsTextualAddress: true,
			maxSyncWaypoints: 25,
			maxAsyncWaypoints: 0,
			sla: 99.9,
			priceTypeId: 2,
			price: 0.005,
			securityCertificateIds: [1, 5],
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

describe("ProvidersService.update — existence & lookup references", () => {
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
			communicationMethodId: 999,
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

describe("ProvidersService — republishing the catalogue (VCAT-02)", () => {
	let repo: ProvidersRepository;
	let service: ProvidersService;
	const id = "018f8c2a-0000-7000-8000-000000000000";

	beforeEach(() => {
		repo = makeRepo();
		service = makeService(repo);
	});

	it("republishes after a successful create", async () => {
		vi.mocked(repo.createAggregate).mockResolvedValue(makeProvider());

		const [error] = await service.create(validInput);

		expect(error).toBeNull();
		expect(publisher.publishInBackground).toHaveBeenCalledTimes(1);
	});

	it("republishes after a successful update", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());
		vi.mocked(repo.updateAggregate).mockResolvedValue(makeProvider());

		const [error] = await service.update(id, validInput);

		expect(error).toBeNull();
		expect(publisher.publishInBackground).toHaveBeenCalledTimes(1);
	});

	it("republishes after a successful delete", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());

		const [error] = await service.delete(id);

		expect(error).toBeNull();
		expect(publisher.publishInBackground).toHaveBeenCalledTimes(1);
	});

	// Every error arm changed nothing, so a publish there would write a
	// snapshot with no news in it — and, on the duplicate-name arm, would do so
	// on behalf of a mutation that never happened.
	it("does not republish when create rejects an unknown lookup reference", async () => {
		const [error] = await service.create({
			...validInput,
			adapterId: 999,
		});

		expect(error).toBeInstanceOf(ValidationException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});

	it("does not republish when create rejects a duplicate name", async () => {
		vi.mocked(repo.getByName).mockResolvedValue(makeProvider());

		const [error] = await service.create(validInput);

		expect(error).toBeInstanceOf(AlreadyExistsException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});

	it("does not republish when the repository raced another create", async () => {
		vi.mocked(repo.createAggregate).mockRejectedValue(
			new AlreadyExistsException("Provider with this name already exists"),
		);

		const [error] = await service.create(validInput);

		expect(error).toBeInstanceOf(AlreadyExistsException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});

	it("does not republish when update cannot find the provider", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(null);

		const [error] = await service.update(id, validInput);

		expect(error).toBeInstanceOf(NotFoundException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});

	it("does not republish when update rejects an unknown lookup reference", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());

		const [error] = await service.update(id, {
			...validInput,
			priceTypeId: 999,
		});

		expect(error).toBeInstanceOf(ValidationException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});

	it("does not republish when the repository raced another update", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(makeProvider());
		vi.mocked(repo.updateAggregate).mockRejectedValue(
			new AlreadyExistsException("Provider with this name already exists"),
		);

		const [error] = await service.update(id, validInput);

		expect(error).toBeInstanceOf(AlreadyExistsException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});

	it("does not republish when delete cannot find the provider", async () => {
		vi.mocked(repo.getByID).mockResolvedValue(null);

		const [error] = await service.delete(id);

		expect(error).toBeInstanceOf(NotFoundException);
		expect(publisher.publishInBackground).not.toHaveBeenCalled();
	});
});
