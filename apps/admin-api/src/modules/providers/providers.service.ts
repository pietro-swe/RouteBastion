import { VendorCatalogPublisher } from "@Modules/vendor-catalog/vendor-catalog.publisher";
import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { ValidationException } from "@Shared/exceptions/validation.exception";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import type {
	ListProvidersOutput,
	ListProvidersQuery,
	Provider as ProviderOutputDto,
	ReferenceDataOutput,
} from "@route-bastion/contracts";
import type { ProviderAggregate, ReferenceData } from "./@types";
import { decodeCursor, encodeCursor } from "./cursor";
import { CreateProviderInput } from "./inputs/create";
import { UpdateProviderInput } from "./inputs/update";
import { ProvidersRepository } from "./providers.repository";

/** The subset of a provider payload that points at lookup rows. */
type LookupReferences = {
	adapterId: number;
	communicationMethodId: number;
	priceTypeId: number;
	securityCertificateIds: number[];
};

@Injectable()
export class ProvidersService {
	constructor(
		private readonly repository: ProvidersRepository,

		// Called on the success branch of each mutation and nowhere else
		// (VCAT-02): an error arm changed nothing, so republishing there would
		// be a write with no news in it. Never awaited — the response must not
		// pay for Redis, and a failed publish must not fail a mutation the
		// database already committed (VCAT-16).
		private readonly publisher: VendorCatalogPublisher,
	) {}

	async listReferenceData(): Promise<ReferenceDataOutput> {
		return this.repository.listReferenceData();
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
		const unknownReference = await this.findUnknownLookupReference(input);

		if (unknownReference) {
			return [unknownReference, null];
		}

		const existing = await this.repository.getByName(input.name);

		if (existing) {
			return [
				new AlreadyExistsException("Provider with this name already exists"),
				null,
			];
		}

		try {
			const created = await this.repository.createAggregate(input);

			this.publisher.publishInBackground();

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

		const unknownReference = await this.findUnknownLookupReference(input);

		if (unknownReference) {
			return [unknownReference, null];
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
			const updated = await this.repository.updateAggregate(id, input);

			this.publisher.publishInBackground();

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

		this.publisher.publishInBackground();

		return [null, null];
	}

	/**
	 * Every id the payload points at must exist in its lookup table.
	 *
	 * Left to the database these would come back as foreign key violations —
	 * a 500 carrying the driver's message, for what is plainly a bad request.
	 * One reference-data read covers all four.
	 */
	private async findUnknownLookupReference(
		input: LookupReferences,
	): Promise<ValidationException | null> {
		const reference = await this.repository.listReferenceData();

		const known = (items: ReferenceData[keyof ReferenceData]): Set<number> =>
			new Set(items.map((item) => item.id));

		if (
			!known(reference.communicationMethods).has(input.communicationMethodId)
		) {
			return new ValidationException(
				`Unknown communicationMethodId: ${input.communicationMethodId}`,
			);
		}

		if (!known(reference.adapters).has(input.adapterId)) {
			return new ValidationException(`Unknown adapterId: ${input.adapterId}`);
		}

		if (!known(reference.priceTypes).has(input.priceTypeId)) {
			return new ValidationException(
				`Unknown priceTypeId: ${input.priceTypeId}`,
			);
		}

		const knownCertificates = known(reference.securityCertificates);
		const unknownCertificateId = input.securityCertificateIds.find(
			(certificateId) => !knownCertificates.has(certificateId),
		);

		if (unknownCertificateId !== undefined) {
			return new ValidationException(
				`Unknown securityCertificateId: ${unknownCertificateId}`,
			);
		}

		return null;
	}
}

function toOutput(provider: ProviderAggregate): ProviderOutputDto {
	return {
		id: provider.id,
		name: provider.name,
		adapterId: provider.adapterId,
		communicationMethodId: provider.communicationMethodId,
		connectionUrl: provider.connectionUrl,
		supportsAsyncOperations: provider.supportsAsyncOperations,
		supportsTextualAddress: provider.supportsTextualAddress,
		maxSyncWaypoints: provider.maxSyncWaypoints,
		maxAsyncWaypoints: provider.maxAsyncWaypoints,
		sla: provider.sla,
		priceTypeId: provider.priceTypeId,
		price: provider.price,
		securityCertificateIds: provider.securityCertificateIds,
		createdAt: provider.createdAt.toISOString(),
		modifiedAt: provider.modifiedAt?.toISOString() ?? null,
	};
}
