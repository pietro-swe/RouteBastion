import type {
	ApiKey,
	CreateApiKeyInput,
	CreatedApiKey,
	ListApiKeysOutput,
	ListApiKeysQuery,
	UpdateApiKeyInput,
} from "@route-bastion/contracts";
import { http } from "@/shared/http/client";

function listParams(query: ListApiKeysQuery): Record<string, string> {
	const params: Record<string, string> = {};

	if (query.cursor) {
		params.cursor = query.cursor;
	}

	return params;
}

export class ApiKeysService {
	static list(
		customerId: string,
		query: ListApiKeysQuery,
	): Promise<ListApiKeysOutput> {
		return http
			.get(`customers/${customerId}/api-keys`, {
				searchParams: listParams(query),
			})
			.json<ListApiKeysOutput>();
	}

	static create(
		customerId: string,
		input: CreateApiKeyInput,
	): Promise<CreatedApiKey> {
		return http
			.post(`customers/${customerId}/api-keys`, { json: input })
			.json<CreatedApiKey>();
	}

	static update(
		customerId: string,
		id: string,
		input: UpdateApiKeyInput,
	): Promise<ApiKey> {
		return http
			.put(`customers/${customerId}/api-keys/${id}`, { json: input })
			.json<ApiKey>();
	}

	static async remove(customerId: string, id: string): Promise<void> {
		await http.delete(`customers/${customerId}/api-keys/${id}`);
	}
}
