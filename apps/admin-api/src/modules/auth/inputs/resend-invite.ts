import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const resendInviteInputSchema = z.object({
	adminId: z.uuid(),
});

export class ResendInviteInput extends createZodDto(resendInviteInputSchema) {}
