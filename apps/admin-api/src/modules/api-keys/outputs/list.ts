import { listApiKeysOutputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListApiKeysOutput = listApiKeysOutputSchema;
export type ListApiKeysOutput = z.infer<typeof listApiKeysOutputSchema>;
