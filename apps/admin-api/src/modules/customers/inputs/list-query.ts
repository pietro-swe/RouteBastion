import { listCustomersQuerySchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListCustomersQuery = listCustomersQuerySchema;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
