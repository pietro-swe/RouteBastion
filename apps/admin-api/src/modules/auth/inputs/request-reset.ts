import { requestResetInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const RequestResetInput = z.compile(requestResetInputSchema);
export type RequestResetInput = z.infer<typeof requestResetInputSchema>;
