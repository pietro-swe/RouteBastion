import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const refreshTokenInputSchema = z.object({
	refreshToken: z.string().min(1),
});

export class RefreshTokenInput extends createZodDto(refreshTokenInputSchema) {}
