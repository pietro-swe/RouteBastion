import { Public } from "@Modules/auth/decorators/public.decorator";
import { status } from "@grpc/grpc-js";
import { Controller } from "@nestjs/common";
import { GrpcMethod, RpcException } from "@nestjs/microservices";
import type { DependencyName } from "../health.probes";
import { HealthProbes } from "../health.probes";

// Wire values from grpc.health.v1.HealthCheckResponse.ServingStatus
// (apps/packages/proto/grpc/health/v1/health.proto).
// No TS codegen from the proto (design decision) -- kept in lockstep by hand.
const SERVING = 1;
const NOT_SERVING = 2;

type HealthCheckRequest = { service?: string };
type HealthCheckResponse = { status: number };

/**
 * Which dependencies each service actually needs, as a table rather than a
 * chain of ifs.
 *
 * KeyValidationService maps to the database alone on purpose: it reads only
 * ApiKeysRepository. Answering NOT_SERVING because the *broker's* Redis is
 * unreachable would tell the broker to stop validating keys over a dependency
 * validation never touches.
 */
const SERVICE_DEPENDENCIES: Record<string, DependencyName[]> = {
	// Empty service name means overall server health. This is what
	// grpc_health_probe and Kubernetes send.
	"": ["database", "cache", "brokerCache"],
	// Answering at all is proof enough that this one is serving.
	"grpc.health.v1.Health": [],
	"routebastion.keyvalidation.v1.KeyValidationService": ["database"],
};

/**
 * Resource pressure (heap, RSS, disk) is deliberately *not* checked here,
 * though GET /health does check it. This service answers a narrower question
 * -- "can I serve RPCs?" -- and being near a memory ceiling is a capacity
 * signal, not an inability to serve. Reporting NOT_SERVING for it would make a
 * load balancer pull an instance that still works.
 */
@Controller()
@Public()
export class HealthGrpcController {
	constructor(private readonly probes: HealthProbes) {}

	@GrpcMethod("Health", "Check")
	async check(request: HealthCheckRequest): Promise<HealthCheckResponse> {
		const service = request.service ?? "";
		const dependencies = SERVICE_DEPENDENCIES[service];

		if (dependencies === undefined) {
			// The spec reserves SERVICE_UNKNOWN for Watch; Check reports an
			// unknown service as NOT_FOUND.
			throw new RpcException({
				code: status.NOT_FOUND,
				message: "unknown service",
			});
		}

		const report = await this.probes.check(dependencies);
		const serving = Object.values(report).every((result) => result.ok);

		return { status: serving ? SERVING : NOT_SERVING };
	}

	// Watch and List are in the proto but have no handler here, so grpc-js
	// answers UNIMPLEMENTED -- which is what the spec expects of a server that
	// does not offer them. Nothing consumes them: grpc_health_probe, the
	// Kubernetes grpc probe and Kong all call Check, and a Docker healthcheck
	// cannot consume a stream at all. Implementing Watch would need a change
	// source, per-subscriber state and teardown on cancel.
}
