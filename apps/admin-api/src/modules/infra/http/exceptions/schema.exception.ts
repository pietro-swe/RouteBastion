import {
	InternalServerErrorException,
	UnprocessableEntityException,
} from "@nestjs/common";
import type { StandardSchemaV1 } from "@standard-schema/spec";

/**
 * Thrown by the global `StandardSchemaValidationPipe` when a request payload
 * fails its schema. Carries the raw issues so the filter can shape the body.
 */
export class SchemaValidationException extends UnprocessableEntityException {
	constructor(readonly issues: readonly StandardSchemaV1.Issue[]) {
		super("Validation failed");
		this.name = "SchemaValidationException";
	}
}

/**
 * Thrown when a *response* fails its serialization schema. That is a bug in our
 * own code, not bad input, so it maps to 500 and the issues never reach the
 * client - the filter only logs them in development.
 */
export class SchemaSerializationException extends InternalServerErrorException {
	constructor(readonly issues: readonly StandardSchemaV1.Issue[]) {
		super("Internal server error");
		this.name = "SchemaSerializationException";
	}
}
