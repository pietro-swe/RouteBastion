import {
	type CanActivate,
	type ExecutionContext,
	Injectable,
	UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { AuthenticatedAdmin } from "../decorators/current-admin.decorator";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import { AccessTokenService } from "../services/access-token";

type AuthRequest = {
	headers?: { authorization?: string };
	admin?: AuthenticatedAdmin;
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly accessTokenService: AccessTokenService,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
			context.getHandler(),
			context.getClass(),
		]);

		if (isPublic) {
			return true;
		}

		const request = context.switchToHttp().getRequest<AuthRequest>();
		const token = this.extractBearerToken(request.headers?.authorization);

		if (!token) {
			throw new UnauthorizedException();
		}

		const [error, claims] = await this.accessTokenService.verify(token);

		if (error || !claims) {
			throw new UnauthorizedException();
		}

		request.admin = { id: claims.sub, email: claims.email };

		return true;
	}

	private extractBearerToken(authorization?: string): string | null {
		const [scheme, token] = authorization?.split(" ") ?? [];

		return scheme === "Bearer" && token ? token : null;
	}
}
