import { listCustomersOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListCustomersOutput = z.compile(listCustomersOutputSchema);
export type ListCustomersOutput = z.infer<typeof listCustomersOutputSchema>;
