import type {
	ListProvidersParams,
	ListProvidersResult,
	ProviderAggregate,
	ReferenceData,
	WriteProviderData,
} from "./@types";

export abstract class ProvidersRepository {
	abstract getByID(id: string): Promise<ProviderAggregate | null>;
	abstract getByName(name: string): Promise<ProviderAggregate | null>;
	abstract list(params: ListProvidersParams): Promise<ListProvidersResult>;
	abstract createAggregate(data: WriteProviderData): Promise<ProviderAggregate>;
	abstract updateAggregate(
		id: string,
		data: WriteProviderData,
	): Promise<ProviderAggregate>;
	abstract softDelete(id: string): Promise<void>;
	abstract listReferenceData(): Promise<ReferenceData>;
}
