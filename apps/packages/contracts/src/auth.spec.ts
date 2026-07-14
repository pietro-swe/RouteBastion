import { describe, expect, it } from "vitest";
import {
	confirmResetInputSchema,
	loginInputSchema,
	meOutputSchema,
	passwordSchema,
	requestResetInputSchema,
	setPasswordInputSchema,
	tokenPairSchema,
} from "./auth";

const VALID_PASSWORD = "correct horse battery"; // 21 chars, >= 12
const SHORT_PASSWORD = "short"; // 5 chars, < 12

describe("passwordSchema", () => {
	it("accepts a password with at least 12 characters", () => {
		expect(passwordSchema.parse(VALID_PASSWORD)).toBe(VALID_PASSWORD);
	});

	it("accepts a password of exactly 12 characters (boundary)", () => {
		expect(passwordSchema.parse("twelve chars")).toBe("twelve chars"); // 12 chars
	});

	it("rejects a password shorter than 12 characters", () => {
		expect(() => passwordSchema.parse(SHORT_PASSWORD)).toThrow();
	});

	it("rejects an 11-character password (boundary)", () => {
		expect(() => passwordSchema.parse("eleven char")).toThrow(); // 11 chars
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("loginInputSchema", () => {
	it("accepts a valid email + password", () => {
		expect(
			loginInputSchema.parse({ email: "ana@rb.io", password: "any-secret" }),
		).toEqual({ email: "ana@rb.io", password: "any-secret" });
	});

	it("does not enforce the min-12 policy on login (short password allowed)", () => {
		expect(
			loginInputSchema.parse({ email: "ana@rb.io", password: "x" }),
		).toEqual({ email: "ana@rb.io", password: "x" });
	});

	it("rejects an invalid email", () => {
		expect(() =>
			loginInputSchema.parse({ email: "not-an-email", password: "any-secret" }),
		).toThrow();
	});

	it("rejects an empty password", () => {
		expect(() =>
			loginInputSchema.parse({ email: "ana@rb.io", password: "" }),
		).toThrow();
	});
});

describe("tokenPairSchema", () => {
	it("accepts an access + refresh token pair", () => {
		expect(
			tokenPairSchema.parse({ accessToken: "a.b.c", refreshToken: "opaque" }),
		).toEqual({ accessToken: "a.b.c", refreshToken: "opaque" });
	});

	it("rejects a pair missing the refresh token", () => {
		expect(() => tokenPairSchema.parse({ accessToken: "a.b.c" })).toThrow();
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("setPasswordInputSchema", () => {
	it("accepts a token + policy-compliant password", () => {
		expect(
			setPasswordInputSchema.parse({ token: "tok", password: VALID_PASSWORD }),
		).toEqual({ token: "tok", password: VALID_PASSWORD });
	});

	it("rejects a password shorter than 12 characters", () => {
		expect(() =>
			setPasswordInputSchema.parse({ token: "tok", password: SHORT_PASSWORD }),
		).toThrow();
	});

	it("rejects an empty token", () => {
		expect(() =>
			setPasswordInputSchema.parse({ token: "", password: VALID_PASSWORD }),
		).toThrow();
	});
});

describe("requestResetInputSchema", () => {
	it("accepts a valid email", () => {
		expect(requestResetInputSchema.parse({ email: "ana@rb.io" })).toEqual({
			email: "ana@rb.io",
		});
	});

	it("rejects an invalid email", () => {
		expect(() => requestResetInputSchema.parse({ email: "nope" })).toThrow();
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("confirmResetInputSchema", () => {
	it("accepts a token + policy-compliant password", () => {
		expect(
			confirmResetInputSchema.parse({ token: "tok", password: VALID_PASSWORD }),
		).toEqual({ token: "tok", password: VALID_PASSWORD });
	});

	it("rejects a password shorter than 12 characters", () => {
		expect(() =>
			confirmResetInputSchema.parse({ token: "tok", password: SHORT_PASSWORD }),
		).toThrow();
	});
});

describe("meOutputSchema", () => {
	it("accepts the current-admin identity subset", () => {
		const me = {
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Ana",
			email: "ana@rb.io",
			status: "ACTIVE" as const,
		};
		expect(meOutputSchema.parse(me)).toEqual(me);
	});

	it("rejects an invalid status", () => {
		expect(() =>
			meOutputSchema.parse({
				id: "018f8c2a-0000-7000-8000-000000000000",
				name: "Ana",
				email: "ana@rb.io",
				status: "PENDING",
			}),
		).toThrow();
	});

	it("rejects a non-uuid id", () => {
		expect(() =>
			meOutputSchema.parse({
				id: "not-a-uuid",
				name: "Ana",
				email: "ana@rb.io",
				status: "ACTIVE",
			}),
		).toThrow();
	});
});
