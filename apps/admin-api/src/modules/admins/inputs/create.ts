import { createAdminInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const CreateAdminInput = z.compile(createAdminInputSchema);
export type CreateAdminInput = z.infer<typeof createAdminInputSchema>;
