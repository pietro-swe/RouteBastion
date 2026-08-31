import { listAdminsQuerySchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const ListAdminsQuery = listAdminsQuerySchema;
export type ListAdminsQuery = z.infer<typeof listAdminsQuerySchema>;
