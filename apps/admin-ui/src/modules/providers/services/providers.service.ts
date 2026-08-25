import type {
	CreateProviderInput,
	ListProvidersOutput,
	ListProvidersQuery,
	Provider,
	ReferenceDataOutput,
	UpdateProviderInput,
} from "@route-bastion/contracts";
import { http } from "@/shared/http/client";

function listParams(query: ListProvidersQuery): Record<string, string> {
	const params: Record<string, string> = {};

	if (query.cursor) {
		params.cursor = query.cursor;
	}

	if (query.search) {
		params.search = query.search;
	}

	return params;
}

export class ProvidersService {
	static list(query: ListProvidersQuery): Promise<ListProvidersOutput> {
		return http
			.get("providers", { searchParams: listParams(query) })
			.json<ListProvidersOutput>();
	}

	static create(input: CreateProviderInput): Promise<Provider> {
		return http.post("providers", { json: input }).json<Provider>();
	}

	static update(id: string, input: UpdateProviderInput): Promise<Provider> {
		return http.put(`providers/${id}`, { json: input }).json<Provider>();
	}

	static async remove(id: string): Promise<void> {
		await http.delete(`providers/${id}`);
	}

	// One call for the four lookups the provider form needs to render.
	static listReferenceData(): Promise<ReferenceDataOutput> {
		return http.get("providers/reference-data").json<ReferenceDataOutput>();
	}
}
