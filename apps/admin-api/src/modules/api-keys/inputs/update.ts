import { updateApiKeyInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class UpdateApiKeyInput extends createZodDto(updateApiKeyInputSchema) {}
