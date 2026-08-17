import { Controller, Get, HttpStatus } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { ListCommunicationMethodsOutput } from "./outputs/communication-methods";
import { ProvidersService } from "./providers.service";

@Controller("providers")
@ApiTags("providers")
export class ProvidersController {
	constructor(private readonly service: ProvidersService) {}

	@Get("communication-methods")
	@ZodResponse({
		status: HttpStatus.OK,
		type: ListCommunicationMethodsOutput,
		description: "List of communication methods providers can expose",
	})
	async listCommunicationMethods(): Promise<ListCommunicationMethodsOutput> {
		return this.service.listCommunicationMethods();
	}
}
