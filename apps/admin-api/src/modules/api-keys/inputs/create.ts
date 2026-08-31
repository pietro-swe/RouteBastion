import { createApiKeyInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const CreateApiKeyInput = createApiKeyInputSchema;
export type CreateApiKeyInput = z.infer<typeof createApiKeyInputSchema>;
