import { listProvidersOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListProvidersOutput = z.compile(listProvidersOutputSchema);
export type ListProvidersOutput = z.infer<typeof listProvidersOutputSchema>;
