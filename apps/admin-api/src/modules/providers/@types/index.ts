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
	accessMethods: { id: string; communicationMethodId: number; url: string }[];
	createdAt: Date;
	modifiedAt: Date | null;
	deletedAt: Date | null;
};

export type CreateProviderData = ProviderConfiguration & {
	name: string;
	accessMethods: { communicationMethodId: number; url: string }[];
};

export type UpdateProviderData = ProviderConfiguration & {
	name: string;
	accessMethods: {
		id?: string;
		communicationMethodId: number;
		url: string;
	}[];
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
