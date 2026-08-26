import { DatabaseModule } from "@Modules/infra/database/database.module";
import { DrizzleVendorCatalogRepository } from "@Modules/infra/database/drizzle/repositories/drizzle-vendor-catalog.repository";
import { VendorCatalogRepository } from "@Modules/vendor-catalog/vendor-catalog.repository";
import { ConfigModule } from "@nestjs/config";
import { Test, type TestingModule } from "@nestjs/testing";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import env from "../src/modules/config/env";

let moduleRef: TestingModule;
let repository: VendorCatalogRepository;
let pool: Pool;

// The seeded lookup ids, alongside the keys the repository must resolve them
// to. Two different integers per lookup, so a test that passed by reading the
// id column would have to produce a number where a key is asserted.
const HTTP = 1;
const PROTOCOL_BUFFERS = 2;
const GOOGLE_FLEET_ROUTING = 1;
const GOOGLE_ROUTES = 2;
const PER_REQUEST = 1;
const PER_WAYPOINT = 2;
const ISO_27001 = 1;
const SOC2 = 5;

type SeedOverrides = {
	id: string;
	name: string;
	adapterId?: number;
	communicationMethodId?: number;
	connectionUrl?: string;
	supportsAsyncOperations?: boolean;
	supportsTextualAddress?: boolean;
	maxSyncWaypoints?: number;
	maxAsyncWaypoints?: number;
	sla?: number;
	priceTypeId?: number;
	price?: number;
	certificateIds?: number[];
	deleted?: boolean;
};

async function seedProvider(overrides: SeedOverrides): Promise<string> {
	const provider = {
		adapterId: GOOGLE_ROUTES,
		communicationMethodId: HTTP,
		connectionUrl: "https://routes.googleapis.com/x",
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeId: PER_WAYPOINT,
		price: 0.005,
		certificateIds: [ISO_27001, SOC2],
		deleted: false,
		...overrides,
	};

	await pool.query(
		`INSERT INTO providers (id, name, adapter_id, communication_method_id, connection_url, deleted_at)
		 VALUES ($1, $2, $3, $4, $5, $6)`,
		[
			provider.id,
			provider.name,
			provider.adapterId,
			provider.communicationMethodId,
			provider.connectionUrl,
			provider.deleted ? new Date() : null,
		],
	);

	await pool.query(
		`INSERT INTO provider_features (provider_id, supports_async_operations, supports_textual_address)
		 VALUES ($1, $2, $3)`,
		[
			provider.id,
			provider.supportsAsyncOperations,
			provider.supportsTextualAddress,
		],
	);

	await pool.query(
		`INSERT INTO provider_constraints (provider_id, max_sync_waypoints, max_async_waypoints, sla)
		 VALUES ($1, $2, $3, $4)`,
		[
			provider.id,
			provider.maxSyncWaypoints,
			provider.maxAsyncWaypoints,
			provider.sla,
		],
	);

	await pool.query(
		`INSERT INTO provider_pricing (provider_id, price_type_id, price)
		 VALUES ($1, $2, $3)`,
		[provider.id, provider.priceTypeId, provider.price],
	);

	for (const certificateId of provider.certificateIds) {
		// biome-ignore lint/performance/noAwaitInLoops: a handful of seed rows; sequential keeps the fixture readable
		await pool.query(
			`INSERT INTO provider_security_certificates (provider_id, certificate_id)
			 VALUES ($1, $2)`,
			[provider.id, certificateId],
		);
	}

	return provider.id;
}

beforeAll(async () => {
	moduleRef = await Test.createTestingModule({
		imports: [
			ConfigModule.forRoot({
				skipProcessEnv: true,
				isGlobal: true,
				load: [env],
			}),
			DatabaseModule,
		],
		providers: [
			{
				provide: VendorCatalogRepository,
				useClass: DrizzleVendorCatalogRepository,
			},
		],
	}).compile();

	await moduleRef.init();

	repository = moduleRef.get(VendorCatalogRepository);
	pool = new Pool({ connectionString: process.env.DATABASE_URL });
});

afterAll(async () => {
	await pool.end();
	await moduleRef.close();
});

beforeEach(async () => {
	await pool.query("TRUNCATE providers CASCADE");
});

describe("VendorCatalogRepository.listCatalogue — live providers (VCAT-07)", () => {
	it("omits a soft-deleted provider and keeps the live ones", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Live Provider",
		});
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000b",
			name: "Deleted Provider",
			deleted: true,
		});

		const catalogue = await repository.listCatalogue();

		expect(catalogue.map((row) => row.id)).toEqual([
			"018f8c2a-0000-7000-8000-00000000000a",
		]);
	});

	it("returns an empty catalogue when every provider is soft-deleted", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Deleted Provider",
			deleted: true,
		});

		expect(await repository.listCatalogue()).toEqual([]);
	});

	it("returns an empty catalogue when there are no providers at all", async () => {
		expect(await repository.listCatalogue()).toEqual([]);
	});

	it("orders the catalogue by id ascending regardless of insertion order", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000c",
			name: "Third",
		});
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "First",
		});
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000b",
			name: "Second",
		});

		const catalogue = await repository.listCatalogue();

		expect(catalogue.map((row) => row.id)).toEqual([
			"018f8c2a-0000-7000-8000-00000000000a",
			"018f8c2a-0000-7000-8000-00000000000b",
			"018f8c2a-0000-7000-8000-00000000000c",
		]);
	});
});

describe("VendorCatalogRepository.listCatalogue — lookups as keys (VCAT-20)", () => {
	it("resolves every lookup to its textual key", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Keyed Provider",
			adapterId: GOOGLE_FLEET_ROUTING,
			communicationMethodId: PROTOCOL_BUFFERS,
			priceTypeId: PER_REQUEST,
			certificateIds: [SOC2, ISO_27001],
		});

		const [row] = await repository.listCatalogue();

		expect(row.adapterKey).toBe("google-fleet-routing");
		expect(row.communicationMethodKey).toBe("PROTOCOL_BUFFERS");
		expect(row.priceTypeKey).toBe("PER_REQUEST");
		expect([...row.securityCertificateKeys].sort()).toEqual([
			"ISO_IEC_27001",
			"SOC2",
		]);
	});

	// The failure this guards against is a row that carries the key *and* the
	// id: the assertions above would still pass while the integer leaked to the
	// publisher, and from there onto the wire.
	it("carries no integer lookup id on the row", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Keyed Provider",
		});

		const [row] = await repository.listCatalogue();

		expect(Object.keys(row).sort()).toEqual([
			"adapterKey",
			"communicationMethodKey",
			"connectionUrl",
			"id",
			"maxAsyncWaypoints",
			"maxSyncWaypoints",
			"name",
			"price",
			"priceTypeKey",
			"securityCertificateKeys",
			"sla",
			"supportsAsyncOperations",
			"supportsTextualAddress",
		]);
	});

	it("returns the remaining provider fields with their persisted values", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Full Provider",
			connectionUrl: "https://routes.googleapis.com/full",
			supportsAsyncOperations: true,
			supportsTextualAddress: false,
			maxSyncWaypoints: 25,
			maxAsyncWaypoints: 10000,
			sla: 99.9,
			price: 0.005,
		});

		const [row] = await repository.listCatalogue();

		expect(row.name).toBe("Full Provider");
		expect(row.connectionUrl).toBe("https://routes.googleapis.com/full");
		expect(row.supportsAsyncOperations).toBe(true);
		expect(row.supportsTextualAddress).toBe(false);
		expect(row.maxSyncWaypoints).toBe(25);
		expect(row.maxAsyncWaypoints).toBe(10000);
		expect(row.sla).toBe(99.9);
		expect(row.price).toBe(0.005);
	});
});

describe("VendorCatalogRepository.listCatalogue — certificates", () => {
	it("returns an empty array, not null, for a provider with no certificates", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Uncertified Provider",
			certificateIds: [],
		});

		const [row] = await repository.listCatalogue();

		expect(row.securityCertificateKeys).toEqual([]);
	});

	// The grouped certificate query is the one place a provider's keys could be
	// attributed to a different provider on the page.
	it("attributes each provider's certificates to that provider only", async () => {
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000a",
			name: "Certified Provider",
			certificateIds: [ISO_27001],
		});
		await seedProvider({
			id: "018f8c2a-0000-7000-8000-00000000000b",
			name: "Uncertified Provider",
			certificateIds: [],
		});

		const catalogue = await repository.listCatalogue();

		expect(catalogue[0].securityCertificateKeys).toEqual(["ISO_IEC_27001"]);
		expect(catalogue[1].securityCertificateKeys).toEqual([]);
	});
});
