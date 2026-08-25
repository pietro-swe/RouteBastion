import type { LookupItem } from "@route-bastion/contracts";

/**
 * The four lookup tables the provider form draws from, fetched together.
 * Serving them as one payload keeps the UI to a single round trip and this
 * module to a single memoized promise.
 */
export type ReferenceData = {
	communicationMethods: LookupItem[];
	adapters: LookupItem[];
	priceTypes: LookupItem[];
	securityCertificates: LookupItem[];
};

type ProviderConfiguration = {
	adapterId: number;
	communicationMethodId: number;
	connectionUrl: string;
	supportsAsyncOperations: boolean;
	supportsTextualAddress: boolean;
	maxSyncWaypoints: number;
	maxAsyncWaypoints: number;
	sla: number;
	priceTypeId: number;
	price: number;
	securityCertificateIds: number[];
};

export type ProviderAggregate = ProviderConfiguration & {
	id: string;
	name: string;
	createdAt: Date;
	modifiedAt: Date | null;
	deletedAt: Date | null;
};

/**
 * One type for both writes. Create and update carried different shapes only
 * because an access method had a row identity the update had to preserve
 * (`id?`); with the connection collapsed onto the provider (AD-040), the two
 * payloads are the same thing.
 */
export type WriteProviderData = ProviderConfiguration & {
	name: string;
};

export type ProvidersCursor = {
	createdAt: Date;
	id: string;
};

export type ListProvidersParams = {
	limit: number;
	search?: string;
	cursor?: ProvidersCursor;
};

export type ListProvidersResult = {
	items: ProviderAggregate[];
	nextCursor: ProvidersCursor | null;
};
