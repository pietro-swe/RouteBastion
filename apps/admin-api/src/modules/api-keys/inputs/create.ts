import { createApiKeyInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class CreateApiKeyInput extends createZodDto(createApiKeyInputSchema) {}
