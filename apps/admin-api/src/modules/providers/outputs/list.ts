import { listProvidersOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListProvidersOutput extends createZodDto(
	listProvidersOutputSchema,
) {}
