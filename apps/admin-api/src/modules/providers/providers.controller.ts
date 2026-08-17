import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
	BadRequestException,
	Body,
	ConflictException,
	Controller,
	Get,
	HttpStatus,
	Post,
	Query,
} from "@nestjs/common";
import {
	ApiBadRequestResponse,
	ApiConflictResponse,
	ApiTags,
} from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { CreateProviderInput } from "./inputs/create";
import { ListProvidersQuery } from "./inputs/list-query";
import { ListCommunicationMethodsOutput } from "./outputs/communication-methods";
import { ListProvidersOutput } from "./outputs/list";
import { ProviderOutput } from "./outputs/provider";
import { ProvidersService } from "./providers.service";

@Controller("providers")
@ApiTags("providers")
export class ProvidersController {
	constructor(private readonly service: ProvidersService) {}

	@Post()
	@ZodResponse({
		status: HttpStatus.CREATED,
		type: ProviderOutput,
		description: "Successfully created a new provider",
	})
	@ApiConflictResponse({
		type: ErrorOutput.Output,
		description: "A provider with the provided name already exists",
	})
	@ApiBadRequestResponse({
		type: ErrorOutput.Output,
		description: "A communicationMethodId does not exist",
	})
	async create(@Body() input: CreateProviderInput): Promise<ProviderOutput> {
		const [error, output] = await this.service.create(input);

		if (error) {
			if (error instanceof AlreadyExistsException) {
				throw new ConflictException({ error: error.message });
			}

			throw new BadRequestException({ error: error.message });
		}

		return output;
	}

	@Get("communication-methods")
	@ZodResponse({
		status: HttpStatus.OK,
		type: ListCommunicationMethodsOutput,
		description: "List of communication methods providers can expose",
	})
	async listCommunicationMethods(): Promise<ListCommunicationMethodsOutput> {
		return this.service.listCommunicationMethods();
	}

	@Get()
	@ZodResponse({
		status: HttpStatus.OK,
		type: ListProvidersOutput,
		description: "Paginated list of providers",
	})
	async list(@Query() query: ListProvidersQuery): Promise<ListProvidersOutput> {
		return this.service.list(query);
	}
}
