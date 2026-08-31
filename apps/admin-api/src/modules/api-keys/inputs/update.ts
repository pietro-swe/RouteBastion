import { updateApiKeyInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const UpdateApiKeyInput = z.compile(updateApiKeyInputSchema);
export type UpdateApiKeyInput = z.infer<typeof updateApiKeyInputSchema>;
