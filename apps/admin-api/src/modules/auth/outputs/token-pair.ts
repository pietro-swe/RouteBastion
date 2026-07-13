import { tokenPairSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class TokenPairOutput extends createZodDto(tokenPairSchema) {}
