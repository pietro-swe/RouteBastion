import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { NotFoundException as DomainNotFoundException } from "@Shared/exceptions/not-found.exception";
import { SchemaResponse } from "@Shared/http/decorators/schema-response";
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
	BadRequestException,
	Body,
	ConflictException,
	Controller,
	Delete,
	Get,
	HttpCode,
	HttpStatus,
	NotFoundException,
	Param,
	ParseUUIDPipe,
	Post,
	Put,
	Query,
} from "@nestjs/common";
import {
	ApiBadRequestResponse,
	ApiConflictResponse,
	ApiNoContentResponse,
	ApiNotFoundResponse,
	ApiTags,
} from "@nestjs/swagger";
import { CreateProviderInput } from "./inputs/create";
import { ListProvidersQuery } from "./inputs/list-query";
import { UpdateProviderInput } from "./inputs/update";
import { ListProvidersOutput } from "./outputs/list";
import { ProviderOutput } from "./outputs/provider";
import { ReferenceDataOutput } from "./outputs/reference-data";
import { ProvidersService } from "./providers.service";

@Controller("providers")
@ApiTags("providers")
export class ProvidersController {
	constructor(private readonly service: ProvidersService) {}

	@Post()
	@SchemaResponse({
		status: HttpStatus.CREATED,
		schema: ProviderOutput,
		description: "Successfully created a new provider",
	})
	@ApiConflictResponse({
		standardSchema: ErrorOutput,
		description: "A provider with the provided name already exists",
	})
	@ApiBadRequestResponse({
		standardSchema: ErrorOutput,
		description: "A referenced lookup id does not exist",
	})
	async create(
		@Body({ schema: CreateProviderInput }) input: CreateProviderInput,
	): Promise<ProviderOutput> {
		const [error, output] = await this.service.create(input);

		if (error) {
			throw this.toHttpException(error);
		}

		return output;
	}

	// One route for all four lookups. The provider form needs every one of
	// them to render, so serving them separately would only buy the UI four
	// round trips instead of one.
	@Get("reference-data")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ReferenceDataOutput,
		description:
			"Lookup rows the provider form draws from: communication methods, adapters, price types and security certificates",
	})
	async listReferenceData(): Promise<ReferenceDataOutput> {
		return this.service.listReferenceData();
	}

	@Get()
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ListProvidersOutput,
		description: "Paginated list of providers",
	})
	async list(
		@Query({ schema: ListProvidersQuery }) query: ListProvidersQuery,
	): Promise<ListProvidersOutput> {
		return this.service.list(query);
	}

	@Put(":id")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ProviderOutput,
		description: "Successfully updated the provider",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No provider found with the provided ID",
	})
	@ApiConflictResponse({
		standardSchema: ErrorOutput,
		description: "A provider with the provided name already exists",
	})
	@ApiBadRequestResponse({
		standardSchema: ErrorOutput,
		description: "A referenced lookup id does not exist",
	})
	async update(
		@Param("id", ParseUUIDPipe) id: string,
		@Body({ schema: UpdateProviderInput }) input: UpdateProviderInput,
	): Promise<ProviderOutput> {
		const [error, output] = await this.service.update(id, input);

		if (error) {
			throw this.toHttpException(error);
		}

		return output;
	}

	@Delete(":id")
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Successfully deleted the provider" })
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No provider found with the provided ID",
	})
	async delete(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
		const [error] = await this.service.delete(id);

		if (error) {
			throw this.toHttpException(error);
		}
	}

	private toHttpException(
		error: AlreadyExistsException | DomainNotFoundException | Error,
	): ConflictException | NotFoundException | BadRequestException {
		if (error instanceof AlreadyExistsException) {
			return new ConflictException({ error: error.message });
		}

		if (error instanceof DomainNotFoundException) {
			return new NotFoundException({ error: error.message });
		}

		return new BadRequestException({ error: error.message });
	}
}
