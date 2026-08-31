import { createAdminInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const CreateAdminInput = createAdminInputSchema;
export type CreateAdminInput = z.infer<typeof createAdminInputSchema>;
