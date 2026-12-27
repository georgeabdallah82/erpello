import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { customerGroups, loadCustomer } from '@/lib/customers'
import { LANGUAGE_NAMES, isLocale } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { listOf, priceLists } from '@/lib/price-lists'
import { formatMoney } from '@/lib/money'
import { db } from '@/lib/prisma'
import { owedBy } from '@/lib/receivables-server'
import { Addresses } from './addresses'
import { CustomerActions } from './customer-actions'
import { PriceCheck } from './price-check'

export async function generateMetadata() { return { title: (await getI18n()).t('page.customers') } }
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('customers.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), c = await loadCustomer((await params).id)
  if (!c) notFound()
  const canEdit = hasPermission(user, 'customers.manage'), seesPrices = hasPermission(user, 'priceLists.view'), canList = hasPermission(user, 'priceLists.manage'), language = isLocale(c.language) ? c.language : 'en'
  const [groups, lists, list] = await Promise.all([canEdit ? customerGroups() : [], canEdit && canList ? priceLists() : [], seesPrices ? listOf(c.id) : null])
  const owes = hasPermission(user, 'receivables.view') ? await owedBy(db, c.id) : null
  const fact = (label: string, value: React.ReactNode) => value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null
  return <><div className="page-head"><div><h1><bdi>{c.name}</bdi></h1><p><span className="ltr">{c.code}</span>{!c.active && <> <span className="pill">{t('locations.offState')}</span></>}</p></div><div className="row"><Link className="btn" href="/admin/customers">{t('page.customers')}</Link>
      {canEdit && <CustomerActions customer={{ id: c.id, code: c.code, name: c.name, contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', vatNumber: c.vatNumber ?? '', language, notes: c.notes ?? '', active: c.active, priceListId: c.priceListId ?? '', groups: c.groups.map(g => g.tag.value) }} choices={{ groups: groups.map(g => g.value), lists: lists.map(l => ({ id: l.id, name: l.name })), canGroup: hasPermission(user, 'customerTags.manage'), canList }} />}</div></div>
    <section className="card"><h2>{t('products.details')}</h2><dl className="guide">{fact(t('common.phone'), c.phone && <a className="ltr" href={`tel:${c.phoneKey ? `+${c.phoneKey}` : c.phone}`}>{c.phone}</a>)}{fact(t('customers.contact'), c.contact && <bdi>{c.contact}</bdi>)}{fact(t('common.email'), c.email && <a className="ltr" href={`mailto:${c.email}`}>{c.email}</a>)}{fact(t('company.vatNumber'), c.vatNumber && <span className="ltr">{c.vatNumber}</span>)}
      {fact(t('customers.language'), LANGUAGE_NAMES[language])}{fact(t('customers.groups'), c.groups.length ? c.groups.map((g, i) => <span key={g.tag.id}>{i > 0 && t('common.comma')}<bdi>{g.tag.value}</bdi></span>) : null)}{fact(t('suppliers.notes'), c.notes && <bdi>{c.notes}</bdi>)}</dl></section>
    {owes && <section className="card"><h2>{t('customers.account')}</h2><p>{owes.owed ? t('receivables.owes', { amount: formatMoney(owes.owed, locale) }) : owes.ahead ? t('receivables.ahead', { amount: formatMoney(owes.ahead, locale) }) : t('statement.even')}</p><div className="row">{hasPermission(user, 'receivables.manage') && c.active && <Link className="btn" href={`/admin/invoices/new?customer=${c.id}`}>{t('invoices.add')}</Link>}<Link className="btn" href={`/admin/receivables/${c.id}`}>{t('statement.title')}</Link></div></section>}
    <Addresses customerId={c.id} canEdit={canEdit} rows={c.addresses.map(a => ({ id: a.id, label: a.label ?? '', name: a.name ?? '', phone: a.phone ?? '', line1: a.line1, line2: a.line2 ?? '', city: a.city, region: a.region ?? '', notes: a.notes ?? '', isDefault: a.isDefault }))} />
    {seesPrices && <section className="card"><h2>{t('customers.prices')}</h2><p>{list ? t(list.own ? 'customers.prices.own' : 'customers.prices.group', { name: list.name }) : t('customers.prices.normal')} {list && <Link href={`/admin/price-lists/${list.id}`}>{t('customers.prices.see')}</Link>}</p><PriceCheck customerId={c.id} /></section>}
  </>
}
