export class PasswordCreationPendingException extends Error {
	constructor(message?: string) {
		super(
			message ?? "Use the invite link to set your password before signing in",
		);
		// biome-ignore lint/security/noSecrets: exception name, not a secret
		this.name = "PasswordCreationPendingException";
	}
}
