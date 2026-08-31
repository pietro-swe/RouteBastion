import { meOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const MeOutput = meOutputSchema;
export type MeOutput = z.infer<typeof meOutputSchema>;
