import { SchemaResponse } from "@Shared/http/decorators/schema-response";
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
	Body,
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
	ApiNoContentResponse,
	ApiNotFoundResponse,
	ApiTags,
} from "@nestjs/swagger";
import { ApiKeysService } from "./api-keys.service";
import { CreateApiKeyInput } from "./inputs/create";
import { ListApiKeysQuery } from "./inputs/list-query";
import { UpdateApiKeyInput } from "./inputs/update";
import { ApiKeyOutput } from "./outputs/api-key";
import { CreatedApiKeyOutput } from "./outputs/create";
import { ListApiKeysOutput } from "./outputs/list";

@Controller("customers/:customerId/api-keys")
@ApiTags("api-keys")
export class ApiKeysController {
	constructor(private readonly service: ApiKeysService) {}

	@Post()
	@SchemaResponse({
		status: HttpStatus.CREATED,
		schema: CreatedApiKeyOutput,
		description: "Created an API key; the plaintext secret is returned once",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No customer found with the provided ID",
	})
	async create(
		@Param("customerId", ParseUUIDPipe) customerId: string,
		@Body({ schema: CreateApiKeyInput }) input: CreateApiKeyInput,
	): Promise<CreatedApiKeyOutput> {
		const [error, output] = await this.service.create(customerId, input);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Get()
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ListApiKeysOutput,
		description: "Paginated list of the customer's API keys",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No customer found with the provided ID",
	})
	async list(
		@Param("customerId", ParseUUIDPipe) customerId: string,
		@Query({ schema: ListApiKeysQuery }) query: ListApiKeysQuery,
	): Promise<ListApiKeysOutput> {
		const [error, output] = await this.service.list(customerId, query);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Put(":id")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ApiKeyOutput,
		description: "Renamed the API key",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No customer or API key found with the provided IDs",
	})
	async update(
		@Param("customerId", ParseUUIDPipe) customerId: string,
		@Param("id", ParseUUIDPipe) id: string,
		@Body({ schema: UpdateApiKeyInput }) input: UpdateApiKeyInput,
	): Promise<ApiKeyOutput> {
		const [error, output] = await this.service.update(customerId, id, input);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Delete(":id")
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Revoked the API key" })
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No active API key found with the provided IDs",
	})
	async revoke(
		@Param("customerId", ParseUUIDPipe) customerId: string,
		@Param("id", ParseUUIDPipe) id: string,
	): Promise<void> {
		const [error] = await this.service.revoke(customerId, id);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}
	}
}
