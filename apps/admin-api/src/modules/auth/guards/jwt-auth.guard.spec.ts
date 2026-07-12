import type { ExecutionContext } from "@nestjs/common";
import { UnauthorizedException } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { describe, expect, it, vi } from "vitest";
import type { AccessTokenService } from "../services/access-token";
import { JwtAuthGuard } from "./jwt-auth.guard";

type MutableRequest = {
	headers: { authorization?: string };
	admin?: { id: string; email: string };
};

function makeContext(request: MutableRequest): ExecutionContext {
	return {
		switchToHttp: () => ({ getRequest: () => request }),
		getHandler: () => undefined,
		getClass: () => undefined,
	} as unknown as ExecutionContext;
}

function makeReflector(isPublic: boolean): Reflector {
	return {
		getAllAndOverride: vi.fn().mockReturnValue(isPublic),
	} as unknown as Reflector;
}

function makeAccessToken(): AccessTokenService {
	return { verify: vi.fn() } as unknown as AccessTokenService;
}

describe("JwtAuthGuard grants access", () => {
	it("allows a public route without requiring a token", async () => {
		const accessToken = makeAccessToken();
		const guard = new JwtAuthGuard(makeReflector(true), accessToken);
		const request: MutableRequest = { headers: {} };

		await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
		expect(accessToken.verify).not.toHaveBeenCalled();
		expect(request.admin).toBeUndefined();
	});

	it("injects request.admin from the verified claims on a valid Bearer token", async () => {
		const accessToken = makeAccessToken();
		vi.mocked(accessToken.verify).mockResolvedValue([
			null,
			{ sub: "admin-1", email: "a@rb.io", iat: 1, exp: 2 },
		]);
		const guard = new JwtAuthGuard(makeReflector(false), accessToken);
		const request: MutableRequest = {
			headers: { authorization: "Bearer good.token" },
		};

		const result = await guard.canActivate(makeContext(request));

		expect(result).toBe(true);
		expect(accessToken.verify).toHaveBeenCalledWith("good.token");
		expect(request.admin).toEqual({ id: "admin-1", email: "a@rb.io" });
	});
});

describe("JwtAuthGuard denies access", () => {
	it("rejects a request with no Authorization header (401)", async () => {
		const accessToken = makeAccessToken();
		const guard = new JwtAuthGuard(makeReflector(false), accessToken);
		const request: MutableRequest = { headers: {} };

		await expect(
			guard.canActivate(makeContext(request)),
		).rejects.toBeInstanceOf(UnauthorizedException);
		expect(accessToken.verify).not.toHaveBeenCalled();
	});

	it("rejects an invalid or expired token (401)", async () => {
		const accessToken = makeAccessToken();
		vi.mocked(accessToken.verify).mockResolvedValue([
			new Error("expired"),
			null,
		]);
		const guard = new JwtAuthGuard(makeReflector(false), accessToken);
		const request: MutableRequest = {
			headers: { authorization: "Bearer bad.token" },
		};

		await expect(
			guard.canActivate(makeContext(request)),
		).rejects.toBeInstanceOf(UnauthorizedException);
		expect(request.admin).toBeUndefined();
	});

	it("rejects a non-Bearer Authorization scheme (401)", async () => {
		const accessToken = makeAccessToken();
		const guard = new JwtAuthGuard(makeReflector(false), accessToken);
		const request: MutableRequest = {
			headers: { authorization: "Basic abc" },
		};

		await expect(
			guard.canActivate(makeContext(request)),
		).rejects.toBeInstanceOf(UnauthorizedException);
		expect(accessToken.verify).not.toHaveBeenCalled();
	});
});
