import { z } from "zod";

export const createApiKeyInputSchema = z.object({
	name: z.string().min(1),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInputSchema>;

export const updateApiKeyInputSchema = z.object({
	name: z.string().min(1),
});
export type UpdateApiKeyInput = z.infer<typeof updateApiKeyInputSchema>;

export const apiKeyStatusSchema = z.enum(["active", "revoked"]);
export type ApiKeyStatus = z.infer<typeof apiKeyStatusSchema>;

export const apiKeyOutputSchema = z.object({
	id: z.uuid(),
	name: z.string(),
	last4: z.string(),
	status: apiKeyStatusSchema,
	lastUsedAt: z.iso.datetime().nullable(),
	revokedAt: z.iso.datetime().nullable(),
	createdAt: z.iso.datetime(),
});
export type ApiKey = z.infer<typeof apiKeyOutputSchema>;

export const createApiKeyOutputSchema = z.object({
	id: z.uuid(),
	name: z.string(),
	last4: z.string(),
	secret: z.string(),
	createdAt: z.iso.datetime(),
});
export type CreatedApiKey = z.infer<typeof createApiKeyOutputSchema>;

export const listApiKeysQuerySchema = z.object({
	cursor: z.string().optional(),
});
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;

export const listApiKeysOutputSchema = z.object({
	customer: z.object({ id: z.uuid(), name: z.string() }),
	items: z.array(apiKeyOutputSchema),
	nextCursor: z.string().nullable(),
});
export type ListApiKeysOutput = z.infer<typeof listApiKeysOutputSchema>;
