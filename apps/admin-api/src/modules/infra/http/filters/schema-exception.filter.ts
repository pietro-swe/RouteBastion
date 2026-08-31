import { env } from "@Modules/config/env";
import {
	ArgumentsHost,
	Catch,
	ExceptionFilter,
	HttpException,
	Logger,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { z } from "zod";
import {
	SchemaSerializationException,
	SchemaValidationException,
} from "../exceptions/schema.exception";

@Catch(HttpException)
export class SchemaExceptionFilter implements ExceptionFilter {
	private readonly logger = new Logger(SchemaExceptionFilter.name);

	catch(exception: HttpException, host: ArgumentsHost) {
		const reply = host.switchToHttp().getResponse<FastifyReply>();

		if (exception instanceof SchemaSerializationException) {
			if (env.NODE_ENV === "development") {
				this.logger.error({
					message: "Schema serialization error",
					error: exception.issues,
				});
			}

			// A response that fails its own schema is our bug, not the caller's:
			// the issues stay in the logs and never reach the client.
			reply.status(exception.getStatus()).send({
				message: "Internal server error",
			});

			return;
		}

		if (exception instanceof SchemaValidationException) {
			if (env.NODE_ENV === "development") {
				this.logger.error({
					message: "Schema validation error",
					error: exception.issues,
				});
			}

			reply.status(exception.getStatus()).send({
				message: "Validation failed",
				errors: z.treeifyError(
					new z.ZodError(exception.issues as z.core.$ZodIssue[]),
				),
			});

			return;
		}

		reply.status(exception.getStatus()).send(exception.getResponse());
	}
}
