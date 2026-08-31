// biome-ignore lint/performance/noNamespaceImport: enumerating every schema the contracts package exports is the point of this test - a named import list would silently stop covering new ones
import * as contracts from "@route-bastion/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { refreshTokenInputSchema } from "../../modules/auth/inputs/refresh-token";
import { resendInviteInputSchema } from "../../modules/auth/inputs/resend-invite";
import { errorOutputSchema } from "./outputs/error";

// The contracts barrel exports helpers alongside schemas, so pick out the
// values that actually implement Standard Schema.
function isStandardSchema(value: unknown): boolean {
	return typeof value === "object" && value !== null && "~standard" in value;
}

const exported: Record<string, unknown> = {
	...contracts,
	refreshTokenInputSchema,
	resendInviteInputSchema,
	errorOutputSchema,
};

const schemas: [string, z.ZodType][] = Object.entries(exported)
	.filter(([, value]) => isStandardSchema(value))
	.map(([name, value]) => [name, value as z.ZodType]);

describe("compiled schemas", () => {
	// z.compile() without `strict` swallows a refusal and hands back the
	// uncompiled schema, so the DTO layer would silently lose its fast path if
	// someone added an async refinement, a z.coerce, a recursive schema, z.xor()
	// or a check with a custom `when`. Running the same compile in strict mode
	// turns that silent perf regression into a failing test.
	it("covers every schema the DTO layer compiles", () => {
		expect(schemas.length).toBeGreaterThanOrEqual(39);
	});

	it.each(schemas)("%s compiles without falling back", (_name, schema) => {
		expect(() => z.compile(schema, { strict: true })).not.toThrow();
	});
});
