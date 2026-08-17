import { Injectable } from "@nestjs/common";
import type { ListCommunicationMethodsOutput } from "@route-bastion/contracts";
import { ProvidersRepository } from "./providers.repository";

@Injectable()
export class ProvidersService {
	constructor(private readonly repository: ProvidersRepository) {}

	async listCommunicationMethods(): Promise<ListCommunicationMethodsOutput> {
		const items = await this.repository.listCommunicationMethods();

		return { items };
	}
}
