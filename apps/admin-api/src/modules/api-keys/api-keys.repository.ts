import type {
	ApiKey,
	ApiKeyByHash,
	CreateApiKeyData,
	ListApiKeysParams,
	ListApiKeysResult,
} from "./@types";

export abstract class ApiKeysRepository {
	abstract getByID(customerId: string, id: string): Promise<ApiKey | null>;
	abstract list(params: ListApiKeysParams): Promise<ListApiKeysResult>;
	abstract create(data: CreateApiKeyData): Promise<ApiKey>;
	abstract updateName(
		customerId: string,
		id: string,
		name: string,
	): Promise<ApiKey>;
	abstract revoke(customerId: string, id: string): Promise<void>;
	abstract getByKeyHash(keyHash: string): Promise<ApiKeyByHash | null>;
	abstract touchLastUsed(id: string): Promise<void>;
}
