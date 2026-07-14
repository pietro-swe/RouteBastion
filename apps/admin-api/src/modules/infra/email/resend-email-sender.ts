import { Resend } from "resend";
import { type EmailMessage, EmailSender } from "./email-sender";

/** Sends transactional email through the Resend HTTP API (production). */
export class ResendEmailSender extends EmailSender {
	private readonly resend: Resend;

	constructor(
		apiKey: string,
		private readonly from: string,
	) {
		super();
		this.resend = new Resend(apiKey);
	}

	async send(message: EmailMessage): Promise<void> {
		const { error } = await this.resend.emails.send({
			from: this.from,
			to: message.to,
			subject: message.subject,
			html: message.html,
		});

		if (error) {
			throw new Error(`Failed to send email: ${error.message}`);
		}
	}
}
