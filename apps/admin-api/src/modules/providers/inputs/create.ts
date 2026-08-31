import { createProviderInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const CreateProviderInput = z.compile(createProviderInputSchema);
export type CreateProviderInput = z.infer<typeof createProviderInputSchema>;
