import { createHash, randomBytes } from "node:crypto";

const PREFIX = "rb_";

export type GeneratedApiKey = {
	token: string;
	keyHash: string;
	last4: string;
};

export function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

export function generateApiKey(): GeneratedApiKey {
	const token = PREFIX + randomBytes(32).toString("base64url");

	return {
		token,
		keyHash: hashToken(token),
		last4: token.slice(-4),
	};
}
