import { updateAdminInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const UpdateAdminInput = updateAdminInputSchema;
export type UpdateAdminInput = z.infer<typeof updateAdminInputSchema>;
