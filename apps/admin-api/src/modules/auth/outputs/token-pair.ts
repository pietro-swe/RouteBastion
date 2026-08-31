import { tokenPairSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const TokenPairOutput = z.compile(tokenPairSchema);
export type TokenPairOutput = z.infer<typeof tokenPairSchema>;
