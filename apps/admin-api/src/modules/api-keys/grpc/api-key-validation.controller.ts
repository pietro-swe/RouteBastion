import { Public } from "@Modules/auth/decorators/public.decorator";
import { Controller } from "@nestjs/common";
import { GrpcMethod } from "@nestjs/microservices";
import {
	ApiKeyValidationService,
	KeyStatus,
} from "../api-key-validation.service";

// Wire values from routebastion.keyvalidation.v1.KeyStatus
// (apps/packages/proto/routebastion/keyvalidation/v1/keyvalidation.proto).
// No TS codegen from the proto (design decision) -- kept in lockstep by hand.
const WIRE_STATUS: Record<KeyStatus, number> = {
	[KeyStatus.Active]: 1, // KEY_STATUS_ACTIVE
	[KeyStatus.Revoked]: 2, // KEY_STATUS_REVOKED
	[KeyStatus.NotFound]: 3, // KEY_STATUS_NOT_FOUND
};

type ValidateRequest = { token: string };
type ValidateResponse = {
	status: number;
	customerId: string;
	apiKeyId: string;
};
type RecordUsageRequest = { apiKeyId: string };
type RecordUsageResponse = Record<string, never>;

@Controller()
@Public()
export class ApiKeyValidationController {
	constructor(private readonly service: ApiKeyValidationService) {}

	@GrpcMethod("KeyValidationService", "Validate")
	async validate(request: ValidateRequest): Promise<ValidateResponse> {
		const result = await this.service.validate(request.token);

		return {
			status: WIRE_STATUS[result.status],
			customerId: result.customerId ?? "",
			apiKeyId: result.apiKeyId ?? "",
		};
	}

	@GrpcMethod("KeyValidationService", "RecordUsage")
	async recordUsage(request: RecordUsageRequest): Promise<RecordUsageResponse> {
		await this.service.recordUsage(request.apiKeyId);

		return {};
	}
}
