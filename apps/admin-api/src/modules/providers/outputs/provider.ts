import { providerOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ProviderOutput extends createZodDto(providerOutputSchema) {}
