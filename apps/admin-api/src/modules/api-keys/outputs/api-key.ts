import { apiKeyOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ApiKeyOutput = apiKeyOutputSchema;
export type ApiKeyOutput = z.infer<typeof apiKeyOutputSchema>;
