import { confirmResetInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ConfirmResetInput = z.compile(confirmResetInputSchema);
export type ConfirmResetInput = z.infer<typeof confirmResetInputSchema>;
