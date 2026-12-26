import { db } from '@/lib/prisma'

// The company's own details. The only place names, logo, country and time zone come from.
export async function getCompanyProfile() { return db.companyProfile.findUniqueOrThrow({ where: { id: 1 } }) }

export const TIME_ZONES = Intl.supportedValuesOf('timeZone')
// ISO 3166-1. Names come from the browser's or server's own list, in the person's language.
export const COUNTRIES = 'AE AF AL AM AO AR AT AU AZ BA BD BE BF BG BH BI BJ BN BO BR BW BY CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DO DZ EC EE EG ER ES ET FI FR GA GB GE GH GM GN GQ GR GT GW HN HR HT HU ID IE IN IQ IR IS IT JM JO JP KE KG KH KM KR KW KZ LA LB LK LR LS LT LU LV LY MA MD ME MG MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PS PT PY QA RO RS RU RW SA SC SD SE SG SI SK SL SN SO SS ST SV SY SZ TD TG TH TJ TM TN TR TT TW TZ UA UG US UY UZ VE VN YE ZA ZM ZW'.split(' ')
export const validTimeZone = (value: string) => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return !!value } catch { return false } }
