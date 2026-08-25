import type {
	CreateProviderInput,
	Provider,
	ReferenceDataOutput,
} from "@route-bastion/contracts";

// The seeded lookup ids the Admin API ships with.
export const HTTP = 1;
export const PROTOCOL_BUFFERS = 2;
export const GOOGLE_ROUTES = 2;
export const PER_WAYPOINT = 2;
export const ISO_27001 = 1;
export const SOC2 = 5;

export function makeReferenceData(
	overrides: Partial<ReferenceDataOutput> = {},
): ReferenceDataOutput {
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
			{ id: GOOGLE_ROUTES, key: "google-routes", label: "Google Maps Routes" },
		],
		priceTypes: [
			{ id: 1, key: "PER_REQUEST", label: "Por requisição" },
			{ id: PER_WAYPOINT, key: "PER_WAYPOINT", label: "Por waypoint" },
		],
		securityCertificates: [
			{ id: ISO_27001, key: "ISO_IEC_27001", label: "ISO/IEC 27001" },
			{ id: SOC2, key: "SOC2", label: "SOC 2" },
		],
		...overrides,
	};
}

export function makeProvider(overrides: Partial<Provider> = {}): Provider {
	return {
		id: "1",
		name: "Acme Routing",
		adapterId: GOOGLE_ROUTES,
		communicationMethodId: HTTP,
		connectionUrl: "https://a.example.com",
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeId: PER_WAYPOINT,
		price: 0.005,
		securityCertificateIds: [ISO_27001, SOC2],
		createdAt: "2026-06-15T12:00:00.000Z",
		modifiedAt: null,
		...overrides,
	};
}

export function makeProviderInput(
	overrides: Partial<CreateProviderInput> = {},
): CreateProviderInput {
	return {
		name: "Acme Routing",
		adapterId: GOOGLE_ROUTES,
		communicationMethodId: HTTP,
		connectionUrl: "https://a.example.com",
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeId: PER_WAYPOINT,
		price: 0.005,
		securityCertificateIds: [ISO_27001, SOC2],
		...overrides,
	};
}
