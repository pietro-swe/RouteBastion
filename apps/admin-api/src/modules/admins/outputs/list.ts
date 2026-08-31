import { listAdminsOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListAdminsOutput = z.compile(listAdminsOutputSchema);
export type ListAdminsOutput = z.infer<typeof listAdminsOutputSchema>;
