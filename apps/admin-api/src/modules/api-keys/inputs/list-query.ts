import { listApiKeysQuerySchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListApiKeysQuery extends createZodDto(listApiKeysQuerySchema) {}
