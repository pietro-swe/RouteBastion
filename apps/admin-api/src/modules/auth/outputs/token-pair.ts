import { tokenPairSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const TokenPairOutput = tokenPairSchema;
export type TokenPairOutput = z.infer<typeof tokenPairSchema>;
