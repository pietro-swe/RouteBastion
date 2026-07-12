import { z } from "zod";
import { adminStatusSchema } from "./admins.js";

// Password policy: length-first (NIST), minimum 12 characters, no mandatory
// complexity classes. Applied to new-password flows (set-password / reset).
export const passwordSchema = z.string().min(12);
export type Password = z.infer<typeof passwordSchema>;

export const loginInputSchema = z.object({
	email: z.email(),
	// Login accepts any non-empty password and answers with a generic 401 on
	// mismatch; the min-12 policy must not leak through login validation.
	password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const tokenPairSchema = z.object({
	accessToken: z.string(),
	refreshToken: z.string(),
});
export type TokenPair = z.infer<typeof tokenPairSchema>;

export const setPasswordInputSchema = z.object({
	token: z.string().min(1),
	password: passwordSchema,
});
export type SetPasswordInput = z.infer<typeof setPasswordInputSchema>;

export const requestResetInputSchema = z.object({
	email: z.email(),
});
export type RequestResetInput = z.infer<typeof requestResetInputSchema>;

export const confirmResetInputSchema = z.object({
	token: z.string().min(1),
	password: passwordSchema,
});
export type ConfirmResetInput = z.infer<typeof confirmResetInputSchema>;

export const meOutputSchema = z.object({
	id: z.uuid(),
	name: z.string(),
	email: z.email(),
	status: adminStatusSchema,
});
export type MeOutput = z.infer<typeof meOutputSchema>;
