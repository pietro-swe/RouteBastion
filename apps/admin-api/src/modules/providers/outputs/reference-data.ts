import { referenceDataOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ReferenceDataOutput = referenceDataOutputSchema;
export type ReferenceDataOutput = z.infer<typeof referenceDataOutputSchema>;
