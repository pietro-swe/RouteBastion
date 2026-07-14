import { createParamDecorator, type ExecutionContext } from "@nestjs/common";

export interface AuthenticatedAdmin {
	id: string;
	email: string;
}

export const CurrentAdmin = createParamDecorator(
	(
		_data: unknown,
		context: ExecutionContext,
	): AuthenticatedAdmin | undefined => {
		const request = context
			.switchToHttp()
			.getRequest<{ admin?: AuthenticatedAdmin }>();

		return request.admin;
	},
);
