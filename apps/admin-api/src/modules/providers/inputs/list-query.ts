import { listProvidersQuerySchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListProvidersQuery = listProvidersQuerySchema;
export type ListProvidersQuery = z.infer<typeof listProvidersQuerySchema>;
