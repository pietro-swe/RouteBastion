import { listCustomersOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListCustomersOutput = listCustomersOutputSchema;
export type ListCustomersOutput = z.infer<typeof listCustomersOutputSchema>;
