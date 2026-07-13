import type { Env } from "@Modules/config/env";
import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { EmailSender } from "./email-sender";
import { FakeEmailSender } from "./fake-email-sender";
import { ResendEmailSender } from "./resend-email-sender";

@Global()
@Module({
	providers: [
		{
			provide: EmailSender,
			inject: [ConfigService],
			useFactory: (configService: ConfigService<Env, true>): EmailSender => {
				if (configService.get("NODE_ENV") === "production") {
					return new ResendEmailSender(
						configService.get("RESEND_API_KEY"),
						configService.get("EMAIL_FROM"),
					);
				}

				return new FakeEmailSender();
			},
		},
	],
	exports: [EmailSender],
})
export class EmailModule {}
