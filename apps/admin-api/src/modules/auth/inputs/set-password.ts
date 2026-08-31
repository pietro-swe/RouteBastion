import { setPasswordInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const SetPasswordInput = setPasswordInputSchema;
export type SetPasswordInput = z.infer<typeof setPasswordInputSchema>;
