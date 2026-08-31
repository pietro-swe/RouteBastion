import { customerOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const CustomerOutput = z.compile(customerOutputSchema);
export type CustomerOutput = z.infer<typeof customerOutputSchema>;
