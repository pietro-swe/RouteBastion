import { AlreadyExistsException } from "@Shared/exceptions/already-exists.exception";
import { SchemaResponse } from "@Shared/http/decorators/schema-response";
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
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
	ApiConflictResponse,
	ApiNoContentResponse,
	ApiNotFoundResponse,
	ApiTags,
} from "@nestjs/swagger";
import { CustomersService } from "./customers.service";
import { CreateCustomerInput } from "./inputs/create";
import { ListCustomersQuery } from "./inputs/list-query";
import { UpdateCustomerInput } from "./inputs/update";
import { CustomerOutput } from "./outputs/customer";
import { ListCustomersOutput } from "./outputs/list";

@Controller("customers")
@ApiTags("customers")
export class CustomersController {
	constructor(private readonly service: CustomersService) {}

	@Post()
	@SchemaResponse({
		status: HttpStatus.CREATED,
		schema: CustomerOutput,
		description: "Successfully created a new customer",
	})
	@ApiConflictResponse({
		standardSchema: ErrorOutput,
		description:
			"A customer with the provided business identifier already exists",
	})
	async create(
		@Body({ schema: CreateCustomerInput }) input: CreateCustomerInput,
	): Promise<CustomerOutput> {
		const [error, output] = await this.service.create(input);

		if (error) {
			throw new ConflictException({ error: error.message });
		}

		return output;
	}

	@Get()
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ListCustomersOutput,
		description: "Paginated list of customers",
	})
	async list(
		@Query({ schema: ListCustomersQuery }) query: ListCustomersQuery,
	): Promise<ListCustomersOutput> {
		return this.service.list(query);
	}

	@Put(":id")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: CustomerOutput,
		description: "Successfully updated the customer",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No customer found with the provided ID",
	})
	@ApiConflictResponse({
		standardSchema: ErrorOutput,
		description:
			"A customer with the provided business identifier already exists",
	})
	async update(
		@Param("id", ParseUUIDPipe) id: string,
		@Body({ schema: UpdateCustomerInput }) input: UpdateCustomerInput,
	): Promise<CustomerOutput> {
		const [error, output] = await this.service.update(id, input);

		if (error) {
			if (error instanceof AlreadyExistsException) {
				throw new ConflictException({ error: error.message });
			}

			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Delete(":id")
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Successfully deleted the customer" })
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No customer found with the provided ID",
	})
	async delete(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
		const [error] = await this.service.delete(id);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}
	}
}
