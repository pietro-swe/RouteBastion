import { customerOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const CustomerOutput = customerOutputSchema;
export type CustomerOutput = z.infer<typeof customerOutputSchema>;
