import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { MicroserviceOptions } from "@nestjs/microservices";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { AppModule } from "./app.module";
import { init as initDocs } from "./modules/config/docs";
import type { Env } from "./modules/config/env";
import { grpcMicroserviceOptions } from "./modules/config/grpc";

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

	app.connectMicroservice<MicroserviceOptions>(
		grpcMicroserviceOptions(configService.get("GRPC_URL", { infer: true })),
	);

	// Order matters: startAllMicroservices before listen means HTTP accepting a
	// connection implies the gRPC server is already bound. That is what lets the
	// broker gate on this service's HTTP healthcheck and actually be waiting for
	// gRPC. Swapping these two lines turns that dependency into a lie without
	// breaking a single test.
	await app.startAllMicroservices();

	const port = configService.get("PORT", { infer: true });

	await app.listen(port, "0.0.0.0");
}

bootstrap();
