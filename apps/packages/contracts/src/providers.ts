import { z } from "zod";

/**
 * Lookup tables are keyed by an integer inside the Admin API, but the string
 * `key` is what crosses the service boundary: it is the value the broker
 * consumes (`vendorrouter.AdapterGoogleRoutes`, `engine.SecurityCertificate`,
 * …). The id is a foreign key and nothing else.
 */
export const lookupIdSchema = z.int().positive();

export const communicationMethodIdSchema = lookupIdSchema;

export const lookupItemSchema = z.object({
	id: lookupIdSchema,
	key: z.string(),
	label: z.string(),
});
export type LookupItem = z.infer<typeof lookupItemSchema>;

export const referenceDataOutputSchema = z.object({
	communicationMethods: z.array(lookupItemSchema),
	adapters: z.array(lookupItemSchema),
	priceTypes: z.array(lookupItemSchema),
	securityCertificates: z.array(lookupItemSchema),
});
export type ReferenceDataOutput = z.infer<typeof referenceDataOutputSchema>;

/**
 * Scheme-permissive on purpose: a Protocol Buffers endpoint is a `host:port`
 * pair, not an http(s) URL, and `URL.canParse` accepts both.
 */
const connectionUrlSchema = z
	.string()
	.trim()
	.min(1)
	.max(2048)
	.refine((value) => URL.canParse(value), { message: "URL inválida" });

export const securityCertificateIdsSchema = z
	.array(lookupIdSchema)
	.superRefine((certificateIds, ctx) => {
		const seen = new Set<number>();

		certificateIds.forEach((certificateId, index) => {
			if (seen.has(certificateId)) {
				ctx.addIssue({
					code: "custom",
					message: "Certificado duplicado",
					path: [index],
				});
				return;
			}

			seen.add(certificateId);
		});
	});

const INT32_MAX = 2147483647;

/**
 * The provider's writable shape, without the cross-field rule below.
 *
 * It stays separate only so create and update can each apply that rule to the
 * same object without repeating the literal. Neither this nor the refinement
 * leaves the module: `createProviderInputSchema` is what consumers use.
 */
const providerInputShapeSchema = z.object({
	name: z.string().trim().min(1),
	adapterId: lookupIdSchema,
	// One connection per provider, matching engine.VendorConfig, which carries
	// a single ConnectionMethod and ConnectionURL (AD-040).
	communicationMethodId: communicationMethodIdSchema,
	connectionUrl: connectionUrlSchema,
	supportsAsyncOperations: z.boolean(),
	supportsTextualAddress: z.boolean(),
	maxSyncWaypoints: z.int().min(1).max(INT32_MAX),
	maxAsyncWaypoints: z.int().min(0).max(INT32_MAX),
	// A percentage with two decimals: 99.9 is three nines.
	sla: z.number().min(0).max(100).multipleOf(0.01),
	priceTypeId: lookupIdSchema,
	// Six decimals, because per-waypoint pricing lands in the thousandths
	// (Google Routes is ~0.005 per waypoint).
	price: z.number().min(0).multipleOf(0.000001),
	securityCertificateIds: securityCertificateIdsSchema,
});

/**
 * Async support and its ceiling only mean something together.
 *
 * The broker narrows with `SupportsAsync && count <= MaxAsyncWaypoints`, so a
 * provider saved as `true` with a ceiling of 0 passes every field-level check,
 * is accepted, is published — and is then never eligible for an async request,
 * with nothing anywhere reporting why. The inverse pair stores a ceiling that
 * means nothing.
 */
function checkAsyncWaypointPair(
	value: { supportsAsyncOperations: boolean; maxAsyncWaypoints: number },
	ctx: z.core.$RefinementCtx,
): void {
	if (value.supportsAsyncOperations && value.maxAsyncWaypoints < 1) {
		ctx.addIssue({
			code: "custom",
			message:
				"Provedor com operações assíncronas precisa de um máximo de waypoints assíncronos maior que zero",
			path: ["maxAsyncWaypoints"],
		});
		return;
	}

	if (!value.supportsAsyncOperations && value.maxAsyncWaypoints !== 0) {
		ctx.addIssue({
			code: "custom",
			message:
				"Provedor sem operações assíncronas precisa de máximo de waypoints assíncronos igual a zero",
			path: ["maxAsyncWaypoints"],
		});
	}
}

export const createProviderInputSchema = providerInputShapeSchema.superRefine(
	checkAsyncWaypointPair,
);
export type CreateProviderInput = z.infer<typeof createProviderInputSchema>;

export const updateProviderInputSchema = providerInputShapeSchema.superRefine(
	checkAsyncWaypointPair,
);
export type UpdateProviderInput = z.infer<typeof updateProviderInputSchema>;

export const providerOutputSchema = z.object({
	id: z.uuid(),
	name: z.string(),
	adapterId: z.int().positive(),
	communicationMethodId: z.int().positive(),
	connectionUrl: z.string(),
	supportsAsyncOperations: z.boolean(),
	supportsTextualAddress: z.boolean(),
	maxSyncWaypoints: z.int(),
	maxAsyncWaypoints: z.int(),
	sla: z.number(),
	priceTypeId: z.int().positive(),
	price: z.number(),
	securityCertificateIds: z.array(z.int().positive()),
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
