import { adminOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const AdminOutput = z.compile(adminOutputSchema);
export type AdminOutput = z.infer<typeof adminOutputSchema>;
