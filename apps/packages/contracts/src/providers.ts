import { z } from "zod";

export const communicationMethodIdSchema = z.int().positive();

export const communicationMethodOutputSchema = z.object({
	id: z.int().positive(),
	label: z.string(),
});
export type CommunicationMethod = z.infer<
	typeof communicationMethodOutputSchema
>;

export const listCommunicationMethodsOutputSchema = z.object({
	items: z.array(communicationMethodOutputSchema),
});
export type ListCommunicationMethodsOutput = z.infer<
	typeof listCommunicationMethodsOutputSchema
>;

const accessMethodUrlSchema = z
	.string()
	.trim()
	.min(1)
	.max(2048)
	.refine((value) => URL.canParse(value), { message: "URL inválida" });

export const accessMethodInputSchema = z.object({
	id: z.uuid().optional(),
	communicationMethodId: communicationMethodIdSchema,
	url: accessMethodUrlSchema,
});
export type AccessMethodInput = z.infer<typeof accessMethodInputSchema>;

export const accessMethodsInputSchema = z
	.array(accessMethodInputSchema)
	.min(1)
	.superRefine((accessMethods, ctx) => {
		const seen = new Set<string>();

		accessMethods.forEach((accessMethod, index) => {
			const key = `${accessMethod.communicationMethodId}:${accessMethod.url}`;

			if (seen.has(key)) {
				ctx.addIssue({
					code: "custom",
					message: "Método de comunicação e URL duplicados",
					path: [index],
				});
				return;
			}

			seen.add(key);
		});
	});

export const createProviderInputSchema = z.object({
	name: z.string().trim().min(1),
	accessMethods: accessMethodsInputSchema,
	supportsAsyncOperations: z.boolean(),
	maxWaypointsPerRequest: z.int().min(1).max(2147483647),
});
export type CreateProviderInput = z.infer<typeof createProviderInputSchema>;

export const updateProviderInputSchema = z.object({
	name: z.string().trim().min(1),
	accessMethods: accessMethodsInputSchema,
	supportsAsyncOperations: z.boolean(),
	maxWaypointsPerRequest: z.int().min(1).max(2147483647),
});
export type UpdateProviderInput = z.infer<typeof updateProviderInputSchema>;

export const providerAccessMethodOutputSchema = z.object({
	id: z.uuid(),
	communicationMethodId: z.int().positive(),
	url: z.string(),
});
export type ProviderAccessMethod = z.infer<
	typeof providerAccessMethodOutputSchema
>;

export const providerOutputSchema = z.object({
	id: z.uuid(),
	name: z.string(),
	accessMethods: z.array(providerAccessMethodOutputSchema),
	supportsAsyncOperations: z.boolean(),
	maxWaypointsPerRequest: z.int(),
	createdAt: z.iso.datetime(),
	modifiedAt: z.iso.datetime().nullable(),
});
export type Provider = z.infer<typeof providerOutputSchema>;

export const listProvidersQuerySchema = z.object({
	cursor: z.string().optional(),
	search: z.string().optional(),
});
export type ListProvidersQuery = z.infer<typeof listProvidersQuerySchema>;

export const listProvidersOutputSchema = z.object({
	items: z.array(providerOutputSchema),
	nextCursor: z.string().nullable(),
});
export type ListProvidersOutput = z.infer<typeof listProvidersOutputSchema>;
