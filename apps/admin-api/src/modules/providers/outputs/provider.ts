import { providerOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ProviderOutput = z.compile(providerOutputSchema);
export type ProviderOutput = z.infer<typeof providerOutputSchema>;
