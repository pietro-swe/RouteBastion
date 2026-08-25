import type {
	CreateProviderData,
	ListProvidersParams,
	ListProvidersResult,
	ProviderAggregate,
	ReferenceData,
	UpdateProviderData,
} from "./@types";

export abstract class ProvidersRepository {
	abstract getByID(id: string): Promise<ProviderAggregate | null>;
	abstract getByName(name: string): Promise<ProviderAggregate | null>;
	abstract list(params: ListProvidersParams): Promise<ListProvidersResult>;
	abstract createAggregate(
		data: CreateProviderData,
	): Promise<ProviderAggregate>;
	abstract updateAggregate(
		id: string,
		data: UpdateProviderData,
	): Promise<ProviderAggregate>;
	abstract softDelete(id: string): Promise<void>;
	abstract listReferenceData(): Promise<ReferenceData>;
}
