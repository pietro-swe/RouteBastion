export class ValidationException extends Error {
	constructor(message?: string) {
		super(message ?? "Validation failed");
		this.name = "ValidationException";
	}
}
