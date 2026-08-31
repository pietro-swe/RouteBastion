import { requestResetInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const RequestResetInput = requestResetInputSchema;
export type RequestResetInput = z.infer<typeof requestResetInputSchema>;
