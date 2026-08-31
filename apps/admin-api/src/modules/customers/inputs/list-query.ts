import { listCustomersQuerySchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListCustomersQuery = z.compile(listCustomersQuerySchema);
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
