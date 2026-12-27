import { formatDay, isLocale, messagesFor, translator, type Locale, type Translate } from '@/lib/i18n'
import type { getCompanyProfile } from '@/lib/company/profile'
import type { PaperKind } from '@/lib/papers'
import { paperOf } from '@/lib/papers-server'

type Company = Awaited<ReturnType<typeof getCompanyProfile>>
type Customer = { name: string; code?: string; phone: string | null; vatNumber?: string | null; language: string; addresses?: { line1: string; line2: string | null; city: string }[] }
export type Own = Awaited<ReturnType<typeof paperOf>>
export type Say = { t: Translate; locale: Locale }
// A document for a customer is in the customer's language, whoever prints it.
export function sayTo(customer: { language: string }): Say { const locale: Locale = isLocale(customer.language) ? customer.language : 'en'; return { t: translator(messagesFor(locale)), locale } }
// One sheet for a customer: the company with its VAT number at the start, what this is at the end, who it is for under it.
// `logo`: where the logo is, when nobody is signed in; `own` is then what the company chose, read through the link. `kind`: whose title, note and signatures the company may have chosen (lib/papers.ts).
export async function Paper({ kind, company, customer, say: { t, locale }, title, number, days, children, note, logo, own: given }: { own?: Own; kind?: PaperKind; logo?: string; company: Company; customer: Customer; say: Say; title: string; number?: string; days: [label: string, day: Date | string][]; children: React.ReactNode; note?: string | null }) {
  const ar = locale === 'ar', name = company.legalName || (ar && company.nameAr) || company.name, address = (ar && company.addressAr) || company.address, a = customer.addresses?.[0]
  const own = given !== undefined ? given : kind ? await paperOf(kind) : null, heading = (ar ? own?.titleAr : own?.title) || title, foot = (ar ? own?.noteAr : own?.note) || note
  return <article className="paper" data-size={company.paperSize} style={{ '--paper': company.paperColor } as React.CSSProperties} lang={locale} dir={ar ? 'rtl' : 'ltr'}><style>{`@media print { @page { size: ${company.paperSize}; margin: 0; } }`}</style><header><div>{company.logoFile && company.paperLogo && <img src={logo ?? `/api/files/${company.logoFile}`} alt="" />}<strong><bdi>{name}</bdi></strong>{address && <span><bdi>{address}</bdi></span>}{company.phone && <span className="ltr">{company.phone}</span>}{company.vatNumber && <span>{t('company.vatNumber')} <span className="ltr">{company.vatNumber}</span></span>}</div>
      <div><strong className="paper-title">{heading}</strong>{number && <span className="ltr">{number}</span>}{days.map(([label, day]) => <span key={label}>{label} {typeof day === 'string' ? day : formatDay(day, locale)}</span>)}</div></header>
    <section><strong><bdi>{customer.name}</bdi></strong>{a && <span><bdi>{[a.line1, a.line2, a.city].filter(Boolean).join(ar ? '\u060c ' : ', ')}</bdi></span>}{customer.phone && <span className="ltr">{customer.phone}</span>}{customer.vatNumber && <span>{t('company.vatNumber')} <span className="ltr">{customer.vatNumber}</span></span>}</section>
    {children}{own?.signatures && <div className="paper-signs"><span>{t('papers.sign.us', { name })}</span><span>{t('papers.sign.them', { name: customer.name })}</span></div>}{foot && <p className="paper-note"><bdi>{foot}</bdi></p>}</article>
}
