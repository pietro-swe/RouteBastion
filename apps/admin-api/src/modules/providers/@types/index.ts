export type ProviderAggregate = {
	id: string;
	name: string;
	accessMethods: { id: string; communicationMethodId: number; url: string }[];
	supportsAsyncOperations: boolean;
	maxWaypointsPerRequest: number;
	createdAt: Date;
	modifiedAt: Date | null;
	deletedAt: Date | null;
};

export type CreateProviderData = {
	name: string;
	accessMethods: { communicationMethodId: number; url: string }[];
	supportsAsyncOperations: boolean;
	maxWaypointsPerRequest: number;
};

export type UpdateProviderData = {
	name: string;
	accessMethods: {
		id?: string;
		communicationMethodId: number;
		url: string;
	}[];
	supportsAsyncOperations: boolean;
	maxWaypointsPerRequest: number;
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
