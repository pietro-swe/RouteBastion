export class AdminBlockedException extends Error {
	constructor(message?: string) {
		super(message ?? "This account is blocked");
		this.name = "AdminBlockedException";
	}
}
