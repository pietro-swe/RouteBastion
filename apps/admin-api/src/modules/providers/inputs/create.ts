import { createProviderInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const CreateProviderInput = createProviderInputSchema;
export type CreateProviderInput = z.infer<typeof createProviderInputSchema>;
