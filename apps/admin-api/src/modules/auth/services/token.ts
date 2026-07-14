import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";

/**
 * Generates opaque secret tokens (invite/reset/refresh) and hashes them for
 * storage at rest, following the api-keys token pattern.
 */
@Injectable()
export class TokenService {
	generate(): string {
		return randomBytes(32).toString("base64url");
	}

	hash(token: string): string {
		return createHash("sha256").update(token).digest("hex");
	}
}
