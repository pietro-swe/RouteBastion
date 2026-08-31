import { listAdminsQuerySchema } from "@route-bastion/contracts";
import { z } from "zod";

export const ListAdminsQuery = z.compile(listAdminsQuerySchema);
export type ListAdminsQuery = z.infer<typeof listAdminsQuerySchema>;
