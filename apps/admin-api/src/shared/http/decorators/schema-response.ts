import { applyDecorators, HttpCode, SerializeOptions } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import type { StandardSchemaV1 } from "@standard-schema/spec";

type SchemaResponseOptions = {
	status: number;
	schema: StandardSchemaV1;
	description?: string;
};

/**
 * Declares a handler's success response in one place: the status code, the
 * OpenAPI entry, and the schema the `StandardSchemaSerializerInterceptor`
 * validates the payload against on the way out.
 *
 * Replaces nestjs-zod's `@ZodResponse`, which bundled the same three concerns.
 */
export function SchemaResponse({
	status,
	schema,
	description,
}: SchemaResponseOptions) {
	return applyDecorators(
		HttpCode(status),
		ApiResponse({ status, standardSchema: schema, description }),
		SerializeOptions({ schema }),
	);
}
