import { updateAdminInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const UpdateAdminInput = z.compile(updateAdminInputSchema);
export type UpdateAdminInput = z.infer<typeof updateAdminInputSchema>;
