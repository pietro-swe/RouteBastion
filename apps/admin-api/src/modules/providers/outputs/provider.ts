import { providerOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ProviderOutput = providerOutputSchema;
export type ProviderOutput = z.infer<typeof providerOutputSchema>;
