import { meOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const MeOutput = z.compile(meOutputSchema);
export type MeOutput = z.infer<typeof meOutputSchema>;
