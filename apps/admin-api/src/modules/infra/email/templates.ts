import type { EmailMessage } from "./email-sender";

export function inviteEmail(to: string, url: string): EmailMessage {
	return {
		to,
		subject: "Set up your RouteBastion admin password",
		html: `<p>You have been invited to RouteBastion.</p><p><a href="${url}">Set your password</a> to activate your account.</p>`,
	};
}

export function resetEmail(to: string, url: string): EmailMessage {
	return {
		to,
		subject: "Reset your RouteBastion admin password",
		html: `<p><a href="${url}">Reset your password</a>.</p><p>If you did not request this, you can ignore this email.</p>`,
	};
}
