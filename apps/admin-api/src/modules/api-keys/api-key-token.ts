import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";

const PREFIX = "rb_";

export type GeneratedApiKey = {
	token: string;
	keyHash: string;
	last4: string;
};

/**
 * Generates `rb_`-prefixed API keys and hashes them for storage at rest.
 */
@Injectable()
export class ApiKeyTokenService {
	generate(): GeneratedApiKey {
		const token = PREFIX + randomBytes(32).toString("base64url");

		return {
			token,
			keyHash: this.hash(token),
			last4: token.slice(-4),
		};
	}

	hash(token: string): string {
		return createHash("sha256").update(token).digest("hex");
	}
}
