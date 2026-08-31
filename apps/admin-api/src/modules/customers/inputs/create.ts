import { createCustomerInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const CreateCustomerInput = z.compile(createCustomerInputSchema);
export type CreateCustomerInput = z.infer<typeof createCustomerInputSchema>;
