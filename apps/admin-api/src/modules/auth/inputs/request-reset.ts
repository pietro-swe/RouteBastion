import { requestResetInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class RequestResetInput extends createZodDto(requestResetInputSchema) {}
