import { createApiKeyOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const CreatedApiKeyOutput = createApiKeyOutputSchema;
export type CreatedApiKeyOutput = z.infer<typeof createApiKeyOutputSchema>;
