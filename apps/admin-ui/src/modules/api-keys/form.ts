import type { CreateApiKeyInput } from "@route-bastion/contracts";
import { z } from "zod";

export const apiKeyFormSchema = z.object({
	name: z.string().min(1, "Informe o nome"),
});

export type ApiKeyFormValues = z.infer<typeof apiKeyFormSchema>;

export function toApiKeyInput(values: { name: string }): CreateApiKeyInput {
	return { name: values.name };
}
