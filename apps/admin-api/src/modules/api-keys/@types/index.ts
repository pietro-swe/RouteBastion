export type ApiKey = {
	id: string;
	customerId: string;
	name: string;
	last4: string;
	keyHash: string;
	revokedAt: Date | null;
	lastUsedAt: Date | null;
	createdAt: Date;
	modifiedAt: Date | null;
};

export type CreateApiKeyData = {
	customerId: string;
	name: string;
	keyHash: string;
	last4: string;
};

export type UpdateApiKeyData = {
	name: string;
};

export type ApiKeysCursor = {
	createdAt: Date;
	id: string;
};

export type ListApiKeysParams = {
	customerId: string;
	limit: number;
	cursor?: ApiKeysCursor;
};

export type ListApiKeysResult = {
	items: ApiKey[];
	nextCursor: ApiKeysCursor | null;
};

export type ApiKeyByHash = {
	id: string;
	customerId: string;
	revokedAt: Date | null;
};
