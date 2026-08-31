import { loginInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const LoginInput = loginInputSchema;
export type LoginInput = z.infer<typeof loginInputSchema>;
