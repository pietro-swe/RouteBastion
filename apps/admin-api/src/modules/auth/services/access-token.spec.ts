import type { Env } from "@Modules/config/env";
import type { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { beforeEach, describe, expect, it } from "vitest";
import { AccessTokenService } from "./access-token";

const SECRET = "test-access-secret";
const TTL = 900;

function makeConfig(
	overrides: Record<string, unknown> = {},
): ConfigService<Env, true> {
	const values: Record<string, unknown> = {
		JWT_ACCESS_SECRET: SECRET,
		ACCESS_TTL: TTL,
		...overrides,
	};

	return {
		get: (key: string) => values[key],
	} as unknown as ConfigService<Env, true>;
}

describe("AccessTokenService", () => {
	let jwtService: JwtService;
	let service: AccessTokenService;

	beforeEach(() => {
		jwtService = new JwtService();
		service = new AccessTokenService(jwtService, makeConfig());
	});

	it("round-trips the sub and email claims through sign then verify", async () => {
		const token = await service.sign({ sub: "admin-1", email: "a@rb.io" });
		const [error, claims] = await service.verify(token);

		expect(error).toBeNull();
		expect(claims?.sub).toBe("admin-1");
		expect(claims?.email).toBe("a@rb.io");
	});

	it("stamps iat and an exp that is ACCESS_TTL seconds later", async () => {
		const token = await service.sign({ sub: "admin-1", email: "a@rb.io" });
		const [, claims] = await service.verify(token);

		expect(typeof claims?.iat).toBe("number");
		expect(claims?.exp).toBe((claims?.iat ?? 0) + TTL);
	});

	it("rejects an expired token", async () => {
		const expired = await jwtService.signAsync(
			{ sub: "admin-1", email: "a@rb.io" },
			{ secret: SECRET, expiresIn: -60 },
		);

		const [error, claims] = await service.verify(expired);

		expect(error).toBeInstanceOf(Error);
		expect(claims).toBeNull();
	});

	it("rejects a token signed with a different secret", async () => {
		const foreign = await jwtService.signAsync(
			{ sub: "admin-1", email: "a@rb.io" },
			{ secret: "other-secret", expiresIn: TTL },
		);

		const [error, claims] = await service.verify(foreign);

		expect(error).toBeInstanceOf(Error);
		expect(claims).toBeNull();
	});
});
