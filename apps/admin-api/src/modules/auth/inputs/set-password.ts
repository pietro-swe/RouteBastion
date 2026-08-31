import { setPasswordInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const SetPasswordInput = z.compile(setPasswordInputSchema);
export type SetPasswordInput = z.infer<typeof setPasswordInputSchema>;
