import { loginInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const LoginInput = z.compile(loginInputSchema);
export type LoginInput = z.infer<typeof loginInputSchema>;
