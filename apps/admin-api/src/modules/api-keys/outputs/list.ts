import { listApiKeysOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListApiKeysOutput extends createZodDto(listApiKeysOutputSchema) {}
