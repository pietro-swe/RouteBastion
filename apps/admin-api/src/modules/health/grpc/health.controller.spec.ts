import { status } from "@grpc/grpc-js";
import type { RpcException } from "@nestjs/microservices";
import { describe, expect, it, vi } from "vitest";
import type { HealthProbes, ProbeResult } from "../health.probes";
import { HealthGrpcController } from "./health.controller";

const SERVING = 1;
const NOT_SERVING = 2;

const up: ProbeResult = { ok: true, latencyMs: 1 };
const down: ProbeResult = { ok: false, latencyMs: 1, reason: "error" };

function build(report: Record<string, ProbeResult> = {}) {
	const probes = {
		check: vi.fn().mockResolvedValue(report),
	} as unknown as HealthProbes;

	return { probes, controller: new HealthGrpcController(probes) };
}

describe("HealthGrpcController.check", () => {
	it("serves when every dependency of the overall check is up", async () => {
		const { controller, probes } = build({
			database: up,
			cache: up,
			brokerCache: up,
		});

		await expect(controller.check({ service: "" })).resolves.toEqual({
			status: SERVING,
		});
		expect(probes.check).toHaveBeenCalledWith([
			"database",
			"cache",
			"brokerCache",
		]);
	});

	it("treats a missing service field as the overall check", async () => {
		const { controller, probes } = build({
			database: up,
			cache: up,
			brokerCache: up,
		});

		await expect(controller.check({})).resolves.toEqual({ status: SERVING });
		expect(probes.check).toHaveBeenCalledWith([
			"database",
			"cache",
			"brokerCache",
		]);
	});

	it("stops serving when any dependency is down", async () => {
		const { controller } = build({
			database: up,
			cache: down,
			brokerCache: up,
		});

		await expect(controller.check({ service: "" })).resolves.toEqual({
			status: NOT_SERVING,
		});
	});

	// Asserting the argument, not just the result: a regression that goes back
	// to probing everything would still return SERVING here.
	it("narrows key validation to the database alone", async () => {
		const { controller, probes } = build({ database: up });

		await expect(
			controller.check({
				service: "routebastion.keyvalidation.v1.KeyValidationService",
			}),
		).resolves.toEqual({ status: SERVING });
		expect(probes.check).toHaveBeenCalledWith(["database"]);
	});

	it("serves its own health service without probing anything", async () => {
		const { controller, probes } = build({});

		await expect(
			controller.check({ service: "grpc.health.v1.Health" }),
		).resolves.toEqual({ status: SERVING });
		expect(probes.check).toHaveBeenCalledWith([]);
	});

	it("reports an unknown service as NOT_FOUND", async () => {
		const { controller, probes } = build({});

		const error = await controller
			.check({ service: "does.not.Exist" })
			.catch((thrown: RpcException) => thrown);

		expect((error as RpcException).getError()).toMatchObject({
			code: status.NOT_FOUND,
			message: "unknown service",
		});
		expect(probes.check).not.toHaveBeenCalled();
	});
});
