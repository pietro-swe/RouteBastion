import { listApiKeysQuerySchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListApiKeysQuery = listApiKeysQuerySchema;
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;
