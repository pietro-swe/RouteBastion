import { apiKeyOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ApiKeyOutput extends createZodDto(apiKeyOutputSchema) {}
