import { createApiKeyOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class CreatedApiKeyOutput extends createZodDto(
	createApiKeyOutputSchema,
) {}
