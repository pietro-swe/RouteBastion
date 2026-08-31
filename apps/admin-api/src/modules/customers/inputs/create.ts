import { createCustomerInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const CreateCustomerInput = createCustomerInputSchema;
export type CreateCustomerInput = z.infer<typeof createCustomerInputSchema>;
