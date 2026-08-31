import {
	Injectable,
	StandardSchemaSerializerInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { SchemaSerializationException } from "../exceptions/schema.exception";

/**
 * The base interceptor throws a bare `Error` on a failed response schema, which
 * the global `@Catch(HttpException)` filter would not see - the failure would
 * bypass our logging and fall through to Nest's default handler. Overriding the
 * transform lets us raise an HttpException carrying the issues instead.
 */
@Injectable()
export class SchemaSerializerInterceptor extends StandardSchemaSerializerInterceptor {
	// The base class injects the reflector through the internal "Reflector"
	// string alias, and parameter decorators do not survive subclassing, so the
	// constructor has to be restated here for Nest to resolve it.
	constructor(reflector: Reflector) {
		super(reflector);
	}

	override async transformToPlain(
		plainOrClass: unknown,
		schema: StandardSchemaV1,
		validateOptions?: StandardSchemaV1.Options,
	) {
		if (!plainOrClass) {
			return plainOrClass as Record<string, unknown>;
		}

		const result = await schema["~standard"].validate(
			plainOrClass,
			validateOptions,
		);

		if (result.issues) {
			throw new SchemaSerializationException(result.issues);
		}

		return result.value as Record<string, unknown>;
	}
}
