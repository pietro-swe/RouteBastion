import { createApiKeyOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const CreatedApiKeyOutput = z.compile(createApiKeyOutputSchema);
export type CreatedApiKeyOutput = z.infer<typeof createApiKeyOutputSchema>;
