import { join } from "node:path";
import { type MicroserviceOptions, Transport } from "@nestjs/microservices";

/**
 * Resolved relative to this file so one path works in both contexts: compiled,
 * `dist/modules/config/grpc` -> `dist/proto`; under vitest, which runs the
 * TypeScript directly, `src/modules/config/grpc` -> `src/proto`. The latter is
 * a symlink to `apps/packages/proto`, and `nest-cli.json`'s asset glob is what
 * puts the copies under `dist/proto`.
 */
const protoDir = join(__dirname, "../../../proto");

export const KEY_VALIDATION_PROTO_PATH = join(
	protoDir,
	"routebastion/keyvalidation/v1/keyvalidation.proto",
);

const GRPC_PACKAGES = ["routebastion.keyvalidation.v1"];
const GRPC_PROTO_PATHS = [KEY_VALIDATION_PROTO_PATH];

/**
 * The single definition of what the gRPC server speaks.
 *
 * It lives here because `main.ts` and the e2e specs each need it, and three
 * hand-kept copies would drift the moment a proto is added -- leaving the
 * tests asserting against a server that differs from the real one.
 */
export function grpcMicroserviceOptions(url: string): MicroserviceOptions {
	return {
		transport: Transport.GRPC,
		options: {
			package: GRPC_PACKAGES,
			protoPath: GRPC_PROTO_PATHS,
			url,
		},
	};
}
