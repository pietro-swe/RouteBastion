import { apiKeyOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ApiKeyOutput = z.compile(apiKeyOutputSchema);
export type ApiKeyOutput = z.infer<typeof apiKeyOutputSchema>;
