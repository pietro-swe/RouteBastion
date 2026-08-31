import { updateCustomerInputSchema } from "@route-bastion/contracts";
import { z } from "zod";

export const UpdateCustomerInput = z.compile(updateCustomerInputSchema);
export type UpdateCustomerInput = z.infer<typeof updateCustomerInputSchema>;
