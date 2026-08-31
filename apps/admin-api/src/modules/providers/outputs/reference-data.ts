import { referenceDataOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ReferenceDataOutput = z.compile(referenceDataOutputSchema);
export type ReferenceDataOutput = z.infer<typeof referenceDataOutputSchema>;
