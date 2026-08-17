import type {
	CreateProviderData,
	ListProvidersParams,
	ListProvidersResult,
	ProviderAggregate,
	UpdateProviderData,
} from "@Modules/providers/@types";
import { ProvidersRepository } from "@Modules/providers/providers.repository";
import { Injectable } from "@nestjs/common";
import type { CommunicationMethod } from "@route-bastion/contracts";
import { asc } from "drizzle-orm";
import { DrizzleService } from "../drizzle.service";
import { communicationMethods } from "../tables/communication-methods";

@Injectable()
export class DrizzleProvidersRepository extends ProvidersRepository {
	constructor(private readonly drizzle: DrizzleService) {
		super();
	}

	getByID(_id: string): Promise<ProviderAggregate | null> {
		throw new Error("not implemented");
	}

	getByName(_name: string): Promise<ProviderAggregate | null> {
		throw new Error("not implemented");
	}

	list(_params: ListProvidersParams): Promise<ListProvidersResult> {
		throw new Error("not implemented");
	}

	createAggregate(_data: CreateProviderData): Promise<ProviderAggregate> {
		throw new Error("not implemented");
	}

	updateAggregate(
		_id: string,
		_data: UpdateProviderData,
	): Promise<ProviderAggregate> {
		throw new Error("not implemented");
	}

	softDelete(_id: string): Promise<void> {
		throw new Error("not implemented");
	}

	async listCommunicationMethods(): Promise<CommunicationMethod[]> {
		return await this.drizzle.db
			.select()
			.from(communicationMethods)
			.orderBy(asc(communicationMethods.id));
	}
}
