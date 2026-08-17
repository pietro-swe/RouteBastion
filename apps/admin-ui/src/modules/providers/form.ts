import {
	accessMethodInputSchema,
	type CreateProviderInput,
	createProviderInputSchema,
} from "@route-bastion/contracts";
import { z } from "zod";

export const providerFormSchema = createProviderInputSchema.omit({
	accessMethods: true,
});
export type ProviderFormValues = z.infer<typeof providerFormSchema>;

const uiAccessMethodSchema = accessMethodInputSchema.extend({
	id: z.uuid().nullable().optional(),
});

export const accessMethodsSchema = z
	.array(uiAccessMethodSchema)
	.min(1, "Adicione ao menos um método de acesso")
	.superRefine((accessMethods, ctx) => {
		const seen = new Set<string>();

		accessMethods.forEach((accessMethod, index) => {
			const key = `${accessMethod.communicationMethodId}:${accessMethod.url}`;

			if (seen.has(key)) {
				ctx.addIssue({
					code: "custom",
					message: "Método de comunicação e URL duplicados",
					path: [index],
				});
				return;
			}

			seen.add(key);
		});
	});

export interface AccessMethodRow {
	key: number;
	id: string | null;
	communicationMethodId: number | null;
	url: string;
}

export function toProviderInput(
	values: ProviderFormValues,
	rows: AccessMethodRow[],
): CreateProviderInput {
	return {
		...values,
		accessMethods: rows.map((row) => {
			const accessMethod: {
				id?: string;
				communicationMethodId: number;
				url: string;
			} = {
				communicationMethodId: row.communicationMethodId as number,
				url: row.url,
			};

			if (row.id) {
				accessMethod.id = row.id;
			}

			return accessMethod;
		}),
	};
}

export function mapIssuesByIndex(
	issues: readonly { path: PropertyKey[]; message: string }[],
): Record<number, string> {
	const grouped: Record<number, string> = {};

	for (const issue of issues) {
		const index = issue.path[0];

		if (typeof index === "number" && !(index in grouped)) {
			grouped[index] = issue.message;
		}
	}

	return grouped;
}
