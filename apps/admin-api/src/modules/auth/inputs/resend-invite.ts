import { z } from "zod";

export const resendInviteInputSchema = z.object({
	adminId: z.uuid(),
});

export const ResendInviteInput = z.compile(resendInviteInputSchema);
export type ResendInviteInput = z.infer<typeof resendInviteInputSchema>;
