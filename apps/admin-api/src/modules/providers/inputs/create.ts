import { createProviderInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class CreateProviderInput extends createZodDto(
	createProviderInputSchema,
) {}
