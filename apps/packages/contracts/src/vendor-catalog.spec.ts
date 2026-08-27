import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	type CatalogueRow,
	encodeVendorCatalogue,
	type VendorCatalogPayload,
	vendorCatalogSchema,
	vendorEntrySchema,
} from "./vendor-catalog";

/**
 * The golden fixture is hand-written and committed; nothing here writes it.
 * That is the whole of VCAT-24: a field renamed on either side turns this file
 * red instead of producing an "update the fixture" diff.
 */
const goldenFixturePath = fileURLToPath(
	new URL("../vendorcatalog/v1.example.json", import.meta.url),
);
const goldenFixture = JSON.parse(
	readFileSync(goldenFixturePath, "utf8"),
) as VendorCatalogPayload;

const googleRoutesRow: CatalogueRow = {
	id: "0198f3c1-6f5e-7a10-9b22-4c1d8e2f0a77",
	name: "Google Maps Routes",
	adapterKey: "google-routes",
	communicationMethodKey: "PROTOCOL_BUFFERS",
	connectionUrl: "routes.googleapis.com:443",
	supportsAsyncOperations: false,
	supportsTextualAddress: true,
	maxSyncWaypoints: 25,
	maxAsyncWaypoints: 0,
	sla: 99.9,
	priceTypeKey: "PER_WAYPOINT",
	price: 0.005,
	securityCertificateKeys: ["ISO_IEC_27001", "SOC2"],
};

const fleetRoutingRow: CatalogueRow = {
	id: "0198f3c2-8a1b-7c40-8d55-2e9f7b3c1d04",
	name: "Google Cloud Fleet Routing",
	adapterKey: "google-fleet-routing",
	communicationMethodKey: "HTTP",
	connectionUrl: "https://cloudoptimization.googleapis.com",
	supportsAsyncOperations: true,
	supportsTextualAddress: false,
	maxSyncWaypoints: 250,
	maxAsyncWaypoints: 5000,
	sla: 99.95,
	priceTypeKey: "PER_REQUEST",
	price: 12.5,
	securityCertificateKeys: ["SOC2", "ISO_IEC_27001", "PCI_DSS", "FedRAMP"],
};

const fakeRow: CatalogueRow = {
	id: "0198f3c3-1d2e-7f88-a011-63b4c5d6e7f8",
	name: "Fake Route Optimizer",
	adapterKey: "fake",
	communicationMethodKey: "HTTP",
	connectionUrl: "http://fake-vendor:8080",
	supportsAsyncOperations: false,
	supportsTextualAddress: false,
	maxSyncWaypoints: 10,
	maxAsyncWaypoints: 0,
	sla: 100,
	priceTypeKey: "PER_REQUEST",
	price: 0,
	securityCertificateKeys: [],
};

function catalogueRows(): CatalogueRow[] {
	return [googleRoutesRow, fleetRoutingRow, fakeRow].map((row) => ({
		...row,
		securityCertificateKeys: [...row.securityCertificateKeys],
	}));
}

const publishedAt = new Date("2026-08-26T14:03:11.482Z");

describe("vendorCatalogSchema — the golden fixture (VCAT-24)", () => {
	it("encodes the known catalogue into exactly the committed fixture", () => {
		expect(encodeVendorCatalogue(catalogueRows(), publishedAt)).toEqual(
			goldenFixture,
		);
	});

	it("accepts the committed fixture as a valid catalogue envelope", () => {
		expect(vendorCatalogSchema.parse(goldenFixture)).toEqual(goldenFixture);
	});
});

describe("vendorCatalogSchema — envelope (VCAT-04)", () => {
	it("carries exactly version, publishedAt and vendors", () => {
		expect(
			Object.keys(encodeVendorCatalogue(catalogueRows(), publishedAt)),
		).toEqual(["version", "publishedAt", "vendors"]);
	});

	it("stamps version 1 and rejects any other version", () => {
		expect(encodeVendorCatalogue(catalogueRows(), publishedAt).version).toBe(1);
		expect(() =>
			vendorCatalogSchema.parse({ ...goldenFixture, version: 2 }),
		).toThrow();
	});

	it("writes publishedAt as the ISO instant it was given", () => {
		expect(encodeVendorCatalogue([], publishedAt).publishedAt).toBe(
			"2026-08-26T14:03:11.482Z",
		);
	});
});

describe("encodeVendorCatalogue — deterministic ordering (VCAT-04)", () => {
	it("orders vendors by id ascending", () => {
		const encoded = encodeVendorCatalogue(catalogueRows(), publishedAt);

		expect(encoded.vendors.map((vendor) => vendor.id)).toEqual([
			"0198f3c1-6f5e-7a10-9b22-4c1d8e2f0a77",
			"0198f3c2-8a1b-7c40-8d55-2e9f7b3c1d04",
			"0198f3c3-1d2e-7f88-a011-63b4c5d6e7f8",
		]);
	});

	it("produces the same vendors array whatever order the rows arrive in", () => {
		const inOrder = encodeVendorCatalogue(catalogueRows(), publishedAt);
		const reversed = encodeVendorCatalogue(
			catalogueRows().reverse(),
			publishedAt,
		);
		const rotated = encodeVendorCatalogue(
			[fleetRoutingRow, fakeRow, googleRoutesRow],
			publishedAt,
		);

		expect(JSON.stringify(reversed.vendors)).toBe(
			JSON.stringify(inOrder.vendors),
		);
		expect(JSON.stringify(rotated.vendors)).toBe(
			JSON.stringify(inOrder.vendors),
		);
	});

	it("orders securityCertificates by key, whatever order they arrive in", () => {
		const [vendor] = encodeVendorCatalogue(
			[
				{
					...fleetRoutingRow,
					securityCertificateKeys: [
						"SOC2",
						"FedRAMP",
						"PCI_DSS",
						"ISO_IEC_27001",
					],
				},
			],
			publishedAt,
		).vendors;

		expect(vendor?.securityCertificates).toEqual([
			"FedRAMP",
			"ISO_IEC_27001",
			"PCI_DSS",
			"SOC2",
		]);
	});
});

describe("encodeVendorCatalogue — byte stability (VCAT-05)", () => {
	it("serializes an unchanged catalogue identically, differing only in publishedAt", () => {
		const first = encodeVendorCatalogue(catalogueRows(), publishedAt);
		const second = encodeVendorCatalogue(
			catalogueRows(),
			new Date("2026-09-01T08:30:00.000Z"),
		);

		expect(JSON.stringify(second.vendors)).toBe(JSON.stringify(first.vendors));
		expect(second.publishedAt).toBe("2026-09-01T08:30:00.000Z");
		expect(second.publishedAt).not.toBe(first.publishedAt);
	});

	it("does not mutate the rows it was given", () => {
		const rows = catalogueRows();

		encodeVendorCatalogue(rows, publishedAt);

		expect(rows.map((row) => row.id)).toEqual([
			googleRoutesRow.id,
			fleetRoutingRow.id,
			fakeRow.id,
		]);
		expect(rows[1]?.securityCertificateKeys).toEqual([
			"SOC2",
			"ISO_IEC_27001",
			"PCI_DSS",
			"FedRAMP",
		]);
	});
});

describe("vendor catalogue lookups are textual keys (VCAT-20)", () => {
	it("writes every lookup as the row's key, never as an integer id", () => {
		const encoded = encodeVendorCatalogue(catalogueRows(), publishedAt);

		expect(
			encoded.vendors.map((vendor) => [
				vendor.adapter,
				vendor.connectionMethod,
				vendor.priceType,
				...vendor.securityCertificates,
			]),
		).toEqual([
			[
				"google-routes",
				"PROTOCOL_BUFFERS",
				"PER_WAYPOINT",
				"ISO_IEC_27001",
				"SOC2",
			],
			[
				"google-fleet-routing",
				"HTTP",
				"PER_REQUEST",
				"FedRAMP",
				"ISO_IEC_27001",
				"PCI_DSS",
				"SOC2",
			],
			["fake", "HTTP", "PER_REQUEST"],
		]);
	});

	it("rejects an entry whose lookup arrives as an integer id", () => {
		const [validEntry] = goldenFixture.vendors;

		expect(() =>
			vendorEntrySchema.parse({ ...validEntry, adapter: 2 }),
		).toThrow();
		expect(() =>
			vendorEntrySchema.parse({ ...validEntry, connectionMethod: 2 }),
		).toThrow();
		expect(() =>
			vendorEntrySchema.parse({ ...validEntry, priceType: 2 }),
		).toThrow();
		expect(() =>
			vendorEntrySchema.parse({ ...validEntry, securityCertificates: [1, 5] }),
		).toThrow();
	});
});
