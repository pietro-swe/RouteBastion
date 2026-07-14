import { Injectable } from "@nestjs/common";
import { type EmailMessage, EmailSender } from "./email-sender";

/** Captures emails in memory instead of sending them. Used in dev and e2e. */
@Injectable()
export class FakeEmailSender extends EmailSender {
	readonly sent: EmailMessage[] = [];

	send(message: EmailMessage): Promise<void> {
		this.sent.push(message);

		return Promise.resolve();
	}
}
