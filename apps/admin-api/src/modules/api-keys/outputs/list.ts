import { listApiKeysOutputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListApiKeysOutput = z.compile(listApiKeysOutputSchema);
export type ListApiKeysOutput = z.infer<typeof listApiKeysOutputSchema>;
