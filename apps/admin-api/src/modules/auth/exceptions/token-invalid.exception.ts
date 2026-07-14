export class TokenInvalidException extends Error {
	constructor(message?: string) {
		super(message ?? "Token is invalid or expired");
		this.name = "TokenInvalidException";
	}
}
