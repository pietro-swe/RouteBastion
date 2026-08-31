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
	Patch,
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
import { AdminsService } from "./admins.service";
import { CreateAdminInput } from "./inputs/create";
import { ListAdminsQuery } from "./inputs/list-query";
import { UpdateAdminInput } from "./inputs/update";
import { AdminOutput } from "./outputs/admin";
import { ListAdminsOutput } from "./outputs/list";

@Controller("admins")
@ApiTags("admins")
export class AdminsController {
	constructor(private readonly service: AdminsService) {}

	@Post()
	@SchemaResponse({
		status: HttpStatus.CREATED,
		schema: AdminOutput,
		description: "Successfully created a new admin",
	})
	@ApiConflictResponse({
		standardSchema: ErrorOutput,
		description: "An admin with the provided email already exists",
	})
	async create(
		@Body({ schema: CreateAdminInput }) input: CreateAdminInput,
	): Promise<AdminOutput> {
		const [error, output] = await this.service.create(input);

		if (error) {
			throw new ConflictException({ error: error.message });
		}

		return output;
	}

	@Get()
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: ListAdminsOutput,
		description: "Paginated list of admins",
	})
	list(
		@Query({ schema: ListAdminsQuery }) query: ListAdminsQuery,
	): Promise<ListAdminsOutput> {
		return this.service.list(query);
	}

	@Put(":id")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: AdminOutput,
		description: "Successfully updated the admin",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No admin found with the provided ID",
	})
	@ApiConflictResponse({
		standardSchema: ErrorOutput,
		description: "An admin with the provided email already exists",
	})
	async update(
		@Param("id", ParseUUIDPipe) id: string,
		@Body({ schema: UpdateAdminInput }) input: UpdateAdminInput,
	): Promise<AdminOutput> {
		const [error, output] = await this.service.update(id, input);

		if (error) {
			if (error instanceof AlreadyExistsException) {
				throw new ConflictException({ error: error.message });
			}

			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Patch(":id/block")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: AdminOutput,
		description: "Successfully blocked the admin",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No admin found with the provided ID",
	})
	async block(@Param("id", ParseUUIDPipe) id: string): Promise<AdminOutput> {
		const [error, output] = await this.service.block(id);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Patch(":id/unblock")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: AdminOutput,
		description: "Successfully unblocked the admin",
	})
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No admin found with the provided ID",
	})
	async unblock(@Param("id", ParseUUIDPipe) id: string): Promise<AdminOutput> {
		const [error, output] = await this.service.unblock(id);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}

		return output;
	}

	@Delete(":id")
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Successfully deleted the admin" })
	@ApiNotFoundResponse({
		standardSchema: ErrorOutput,
		description: "No admin found with the provided ID",
	})
	async delete(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
		const [error] = await this.service.delete(id);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}
	}
}
