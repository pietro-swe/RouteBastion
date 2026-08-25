import { adapters } from "./tables/adapters";
import { admins } from "./tables/admins";
import { apiKeys } from "./tables/api-keys";
import { communicationMethods } from "./tables/communication-methods";
import { constraints } from "./tables/constraints";
import { customers } from "./tables/customers";
import { priceTypes } from "./tables/price-types";
import { providerAccessMethods } from "./tables/provider-access-methods";
import { providerConstraints } from "./tables/provider-constraints";
import { providerFeatures } from "./tables/provider-features";
import { providerPricing } from "./tables/provider-pricing";
import { providerSecurityCertificates } from "./tables/provider-security-certificates";
import { providers } from "./tables/providers";
import { securityCertificates } from "./tables/security-certificates";
import { vehicles } from "./tables/vehicles";

export const schema = {
	adapters,
	admins,
	apiKeys,
	communicationMethods,
	constraints,
	customers,
	priceTypes,
	providerAccessMethods,
	providerConstraints,
	providerFeatures,
	providerPricing,
	providerSecurityCertificates,
	providers,
	securityCertificates,
	vehicles,
};

export type Schema = typeof schema;
