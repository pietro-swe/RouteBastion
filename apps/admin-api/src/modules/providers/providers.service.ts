import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { ValidationException } from "@Shared/exceptions/validation.exception";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import type {
	ListCommunicationMethodsOutput,
	Provider as ProviderOutputDto,
} from "@route-bastion/contracts";
import type { ProviderAggregate } from "./@types";
import { CreateProviderInput } from "./inputs/create";
import { ProvidersRepository } from "./providers.repository";

@Injectable()
export class ProvidersService {
	constructor(private readonly repository: ProvidersRepository) {}

	async listCommunicationMethods(): Promise<ListCommunicationMethodsOutput> {
		const items = await this.repository.listCommunicationMethods();

		return { items };
	}

	async create(
		input: CreateProviderInput,
	): Promise<
		Result<AlreadyExistsException | ValidationException, ProviderOutputDto>
	> {
		const methods = await this.repository.listCommunicationMethods();
		const knownIds = new Set(methods.map((method) => method.id));

		const unknownId = input.accessMethods.find(
			(accessMethod) => !knownIds.has(accessMethod.communicationMethodId),
		);

		if (unknownId) {
			return [
				new ValidationException(
					`Unknown communicationMethodId: ${unknownId.communicationMethodId}`,
				),
				null,
			];
		}

		const existing = await this.repository.getByName(input.name);

		if (existing) {
			return [
				new AlreadyExistsException("Provider with this name already exists"),
				null,
			];
		}

		try {
			const created = await this.repository.createAggregate({
				name: input.name,
				accessMethods: input.accessMethods,
				supportsAsyncOperations: input.supportsAsyncOperations,
				maxWaypointsPerRequest: input.maxWaypointsPerRequest,
			});

			return [null, toOutput(created)];
		} catch (error) {
			if (error instanceof AlreadyExistsException) {
				return [error, null];
			}

			throw error;
		}
	}
}

function toOutput(provider: ProviderAggregate): ProviderOutputDto {
	return {
		id: provider.id,
		name: provider.name,
		accessMethods: provider.accessMethods.map((accessMethod) => ({
			id: accessMethod.id,
			communicationMethodId: accessMethod.communicationMethodId,
			url: accessMethod.url,
		})),
		supportsAsyncOperations: provider.supportsAsyncOperations,
		maxWaypointsPerRequest: provider.maxWaypointsPerRequest,
		createdAt: provider.createdAt.toISOString(),
		modifiedAt: provider.modifiedAt?.toISOString() ?? null,
	};
}
