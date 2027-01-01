import { closedFeatures, type FeatureId } from '@/lib/features'
import { currentCompany } from '@/lib/company/current'

// Whether this company has a part of a module (lib/features.ts). For what happens by itself, whoever is asking: a promotion
// at the till, points on a sale. Pages and API are closed by lib/auth.ts.
export const hasFeature = async (id: FeatureId) => !closedFeatures(await currentCompany()).includes(id)
