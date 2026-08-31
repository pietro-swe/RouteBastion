import { listProvidersOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListProvidersOutput = listProvidersOutputSchema;
export type ListProvidersOutput = z.infer<typeof listProvidersOutputSchema>;
