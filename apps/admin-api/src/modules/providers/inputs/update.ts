import { updateProviderInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const UpdateProviderInput = updateProviderInputSchema;
export type UpdateProviderInput = z.infer<typeof updateProviderInputSchema>;
