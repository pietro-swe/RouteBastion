import { adminOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const AdminOutput = adminOutputSchema;
export type AdminOutput = z.infer<typeof adminOutputSchema>;
