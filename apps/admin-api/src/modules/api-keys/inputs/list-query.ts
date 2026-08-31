import { listApiKeysQuerySchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListApiKeysQuery = z.compile(listApiKeysQuerySchema);
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;
