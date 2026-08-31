import { listAdminsOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListAdminsOutput = listAdminsOutputSchema;
export type ListAdminsOutput = z.infer<typeof listAdminsOutputSchema>;
