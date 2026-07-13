import { meOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class MeOutput extends createZodDto(meOutputSchema) {}
