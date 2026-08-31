import { updateApiKeyInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const UpdateApiKeyInput = updateApiKeyInputSchema;
export type UpdateApiKeyInput = z.infer<typeof updateApiKeyInputSchema>;
