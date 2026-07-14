import { Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";

type ThrottledRequest = {
	ip?: string;
	ips?: string[];
	body?: { email?: string };
};

/**
 * Tracks login attempts by IP + email so the rate limit is scoped per account
 * per origin (AUTH-05). Routes without an email in the body fall back to IP.
 */
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
	protected getTracker(req: ThrottledRequest): Promise<string> {
		const ip = req.ips?.length ? req.ips[0] : (req.ip ?? "unknown");
		const email = req.body?.email;

		return Promise.resolve(email ? `${ip}:${email}` : ip);
	}
}
