import { listProvidersQuerySchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListProvidersQuery = z.compile(listProvidersQuerySchema);
export type ListProvidersQuery = z.infer<typeof listProvidersQuerySchema>;
