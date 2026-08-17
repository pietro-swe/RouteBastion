import { listProvidersQuerySchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListProvidersQuery extends createZodDto(
	listProvidersQuerySchema,
) {}
