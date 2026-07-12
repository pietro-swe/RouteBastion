import {
	hash as argon2Hash,
	needsRehash as argon2NeedsRehash,
	verify as argon2Verify,
} from "argon2";

export function hash(password: string): Promise<string> {
	return argon2Hash(password);
}

export function verify(digest: string, password: string): Promise<boolean> {
	return argon2Verify(digest, password);
}

export function needsRehash(digest: string): boolean {
	return argon2NeedsRehash(digest);
}
