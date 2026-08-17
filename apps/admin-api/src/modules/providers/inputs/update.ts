import { updateProviderInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class UpdateProviderInput extends createZodDto(
	updateProviderInputSchema,
) {}
