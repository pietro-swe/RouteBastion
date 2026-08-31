import { createApiKeyInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const CreateApiKeyInput = z.compile(createApiKeyInputSchema);
export type CreateApiKeyInput = z.infer<typeof createApiKeyInputSchema>;
