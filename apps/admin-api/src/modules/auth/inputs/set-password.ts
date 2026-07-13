import { setPasswordInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class SetPasswordInput extends createZodDto(setPasswordInputSchema) {}
