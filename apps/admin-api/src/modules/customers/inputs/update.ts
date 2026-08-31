import { updateCustomerInputSchema } from "@route-bastion/contracts";
import type { z } from "zod";

export const UpdateCustomerInput = updateCustomerInputSchema;
export type UpdateCustomerInput = z.infer<typeof updateCustomerInputSchema>;
