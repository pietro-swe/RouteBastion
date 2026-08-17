import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { ValidationException } from "@Shared/exceptions/validation.exception";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import type {
	AccessMethodInput,
	ListCommunicationMethodsOutput,
	ListProvidersOutput,
	ListProvidersQuery,
	Provider as ProviderOutputDto,
} from "@route-bastion/contracts";
import type { ProviderAggregate } from "./@types";
import { decodeCursor, encodeCursor } from "./cursor";
import { CreateProviderInput } from "./inputs/create";
import { UpdateProviderInput } from "./inputs/update";
import { ProvidersRepository } from "./providers.repository";

@Injectable()
export class ProvidersService {
	constructor(private readonly repository: ProvidersRepository) {}

	async listCommunicationMethods(): Promise<ListCommunicationMethodsOutput> {
		const items = await this.repository.listCommunicationMethods();

		return { items };
	}

	async list(query: ListProvidersQuery): Promise<ListProvidersOutput> {
		const cursor = query.cursor ? decodeCursor(query.cursor) : null;

		const result = await this.repository.list({
			limit: 10,
			search: query.search,
			cursor: cursor ?? undefined,
		});

		return {
			items: result.items.map(toOutput),
			nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
		};
	}

	async create(
		input: CreateProviderInput,
	): Promise<
		Result<AlreadyExistsException | ValidationException, ProviderOutputDto>
	> {
		const unknownId = await this.findUnknownCommunicationMethodId(
			input.accessMethods,
		);

		if (unknownId) {
			return [unknownId, null];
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

	async update(
		id: string,
		input: UpdateProviderInput,
	): Promise<
		Result<
			AlreadyExistsException | NotFoundException | ValidationException,
			ProviderOutputDto
		>
	> {
		const existing = await this.repository.getByID(id);

		if (!existing) {
			return [new NotFoundException("Provider not found"), null];
		}

		const unknownId = await this.findUnknownCommunicationMethodId(
			input.accessMethods,
		);

		if (unknownId) {
			return [unknownId, null];
		}

		const nameChanged = input.name !== existing.name;

		if (nameChanged) {
			const owner = await this.repository.getByName(input.name);

			if (owner && owner.id !== id) {
				return [
					new AlreadyExistsException("Provider with this name already exists"),
					null,
				];
			}
		}

		try {
			const updated = await this.repository.updateAggregate(id, {
				name: input.name,
				accessMethods: input.accessMethods,
				supportsAsyncOperations: input.supportsAsyncOperations,
				maxWaypointsPerRequest: input.maxWaypointsPerRequest,
			});

			return [null, toOutput(updated)];
		} catch (error) {
			if (error instanceof AlreadyExistsException) {
				return [error, null];
			}

			throw error;
		}
	}

	async delete(id: string): Promise<Result<NotFoundException, null>> {
		const existing = await this.repository.getByID(id);

		if (!existing) {
			return [new NotFoundException("Provider not found"), null];
		}

		await this.repository.softDelete(id);

		return [null, null];
	}

	private async findUnknownCommunicationMethodId(
		accessMethods: AccessMethodInput[],
	): Promise<ValidationException | null> {
		const methods = await this.repository.listCommunicationMethods();
		const knownIds = new Set(methods.map((method) => method.id));

		const unknownId = accessMethods.find(
			(accessMethod) => !knownIds.has(accessMethod.communicationMethodId),
		);

		if (!unknownId) {
			return null;
		}

		return new ValidationException(
			`Unknown communicationMethodId: ${unknownId.communicationMethodId}`,
		);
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
