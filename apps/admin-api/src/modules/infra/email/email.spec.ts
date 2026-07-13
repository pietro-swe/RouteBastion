import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEmailSender } from "./fake-email-sender";
import { ResendEmailSender } from "./resend-email-sender";
import { inviteEmail, resetEmail } from "./templates";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("resend", () => ({
	Resend: class {
		emails = { send: sendMock };
	},
}));

describe("FakeEmailSender", () => {
	it("captures each sent message in memory", async () => {
		const sender = new FakeEmailSender();

		await sender.send({ to: "a@rb.io", subject: "Hi", html: "<p>hi</p>" });
		await sender.send({ to: "b@rb.io", subject: "Yo", html: "<p>yo</p>" });

		expect(sender.sent).toHaveLength(2);
		expect(sender.sent[0]).toEqual({
			to: "a@rb.io",
			subject: "Hi",
			html: "<p>hi</p>",
		});
	});
});

describe("email templates", () => {
	it("invite template embeds the recipient and the set-password URL", () => {
		// biome-ignore lint/security/noSecrets: test URL, not a secret
		const url = "https://admin.rb.io/auth/set-password?token=abc";
		const message = inviteEmail("ana@rb.io", url);

		expect(message.to).toBe("ana@rb.io");
		expect(message.html).toContain(url);
		expect(message.subject.length).toBeGreaterThan(0);
	});

	it("reset template embeds the reset URL", () => {
		// biome-ignore lint/security/noSecrets: test URL, not a secret
		const url = "https://admin.rb.io/auth/reset-password?token=xyz";
		const message = resetEmail("ana@rb.io", url);

		expect(message.to).toBe("ana@rb.io");
		expect(message.html).toContain(url);
	});
});

describe("ResendEmailSender", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("sends through the Resend SDK with the configured from address", async () => {
		sendMock.mockResolvedValue({ data: { id: "1" }, error: null });
		const sender = new ResendEmailSender("re_key", "noreply@rb.io");

		await sender.send({ to: "ana@rb.io", subject: "Hi", html: "<p>hi</p>" });

		expect(sendMock).toHaveBeenCalledWith({
			from: "noreply@rb.io",
			to: "ana@rb.io",
			subject: "Hi",
			html: "<p>hi</p>",
		});
	});

	it("throws when Resend returns an error", async () => {
		sendMock.mockResolvedValue({ data: null, error: { message: "boom" } });
		const sender = new ResendEmailSender("re_key", "noreply@rb.io");

		await expect(
			sender.send({ to: "ana@rb.io", subject: "Hi", html: "<p>hi</p>" }),
		).rejects.toThrow("boom");
	});
});
