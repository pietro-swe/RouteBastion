import { join } from "node:path";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { type MicroserviceOptions, Transport } from "@nestjs/microservices";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { AppModule } from "./app.module";
import { init as initDocs } from "./modules/config/docs";
import type { Env } from "./modules/config/env";

async function bootstrap() {
	const app = await NestFactory.create<NestFastifyApplication>(
		AppModule,
		new FastifyAdapter(),
	);

	const configService = app.get(ConfigService<Env, true>);

	const env = configService.get("NODE_ENV", {
		infer: true,
	});

	if (env === "development") {
		initDocs(app);
	}

	app.connectMicroservice<MicroserviceOptions>({
		transport: Transport.GRPC,
		options: {
			package: "routebastion.keyvalidation.v1",
			protoPath: join(
				__dirname,
				"proto/routebastion/keyvalidation/v1/keyvalidation.proto",
			),
			url: configService.get("GRPC_URL", { infer: true }),
		},
	});

	await app.startAllMicroservices();

	const port = configService.get("PORT", { infer: true });

	await app.listen(port, "0.0.0.0");
}

bootstrap();
