import { loginInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class LoginInput extends createZodDto(loginInputSchema) {}
