import { referenceDataOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ReferenceDataOutput extends createZodDto(
	referenceDataOutputSchema,
) {}
