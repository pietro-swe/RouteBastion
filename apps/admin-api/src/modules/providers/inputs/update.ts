import { updateProviderInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const UpdateProviderInput = z.compile(updateProviderInputSchema);
export type UpdateProviderInput = z.infer<typeof updateProviderInputSchema>;
