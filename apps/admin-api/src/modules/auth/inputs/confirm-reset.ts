import { confirmResetInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ConfirmResetInput = confirmResetInputSchema;
export type ConfirmResetInput = z.infer<typeof confirmResetInputSchema>;
