import { confirmResetInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ConfirmResetInput extends createZodDto(confirmResetInputSchema) {}
