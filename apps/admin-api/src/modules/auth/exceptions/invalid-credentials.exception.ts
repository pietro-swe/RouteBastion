export class InvalidCredentialsException extends Error {
	constructor(message?: string) {
		super(message ?? "Invalid email or password");
		// biome-ignore lint/security/noSecrets: exception name, not a secret
		this.name = "InvalidCredentialsException";
	}
}
