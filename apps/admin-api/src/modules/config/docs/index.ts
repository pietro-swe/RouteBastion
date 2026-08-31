import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
	DocumentBuilder,
	SwaggerDocumentOptions,
	SwaggerModule,
} from "@nestjs/swagger";
import { createSchema } from "zod-openapi";

// Nest hands raw Standard Schemas to this converter and merges whatever
// components come back into the document. zod-openapi already returns the
// { schema, components } pair in the shape Nest expects.
const documentOptions: SwaggerDocumentOptions = {
	standardSchemaConverter: (schema, { schemaType }) => {
		const converted = createSchema(schema as never, {
			io: schemaType,
			openapiVersion: "3.0.0",
		});

		return { schema: converted.schema, components: converted.components };
	},
};

export function init(app: NestFastifyApplication) {
	const config = new DocumentBuilder()
		.setTitle("RouteBastion Admin API")
		.setDescription("API documentation for RouteBastion Admin")
		.setVersion("1.0")
		.addTag("admins")
		.addTag("api-keys")
		.addTag("constraints")
		.addTag("customers")
		.addTag("vehicles")
		.addTag("providers")
		.addTag("providers-features")
		.addTag("providers-access-methods")
		.addTag("health")
		.build();

	SwaggerModule.setup(
		"api/docs",
		app,
		SwaggerModule.createDocument(app, config, documentOptions),
	);
}
