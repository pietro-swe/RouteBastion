import { z } from "zod";

export const errorOutputSchema = z.object({
	error: z.string(),
});

export const ErrorOutput = z.compile(errorOutputSchema);
export type ErrorOutput = z.infer<typeof errorOutputSchema>;
