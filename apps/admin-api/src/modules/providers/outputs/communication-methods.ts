import { listCommunicationMethodsOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListCommunicationMethodsOutput extends createZodDto(
	listCommunicationMethodsOutputSchema,
) {}
