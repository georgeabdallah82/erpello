import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { companyToday } from '@/lib/batches'
import { customerGroups, loadCustomer } from '@/lib/customers'
import { LANGUAGE_NAMES, formatDateTime, formatDay, isLocale } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { BILL_PILL } from '@/lib/payables'
import { hasPermission } from '@/lib/permissions'
import { listOf, priceLists } from '@/lib/price-lists'
import { formatMoney } from '@/lib/money'
import { getCompanyProfile } from '@/lib/company/profile'
import { pointMoves, pointsOf } from '@/lib/points-server'
import { db } from '@/lib/prisma'
import { sellers } from '@/lib/salespeople-server'
import { ChangePoints } from '../../points/forms'
import { invoiceList, owedBy } from '@/lib/receivables-server'
import { Addresses } from './addresses'
import { CustomerActions } from './customer-actions'
import { PriceCheck } from './price-check'
import { History, RecordPage } from '@/components/record'
import { sees } from '@/lib/auth'

export async function generateMetadata() { return { title: (await getI18n()).t('page.customers') } }
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('customers.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), c = await loadCustomer((await params).id)
  if (!c) notFound()
  const seesPoints = hasPermission(user, 'loyalty.view'), canEdit = hasPermission(user, 'customers.manage'), seesPrices = hasPermission(user, 'priceLists.view'), canList = hasPermission(user, 'priceLists.manage'), language = isLocale(c.language) ? c.language : 'en'
  const [groups, lists, list, people, moves, points, company] = await Promise.all([canEdit ? customerGroups() : [], canEdit && canList ? priceLists() : [], seesPrices ? listOf(c.id) : null, canEdit ? sellers() : [], seesPoints ? pointMoves(c.id) : [], seesPoints ? pointsOf(db, c.id) : 0, getCompanyProfile()])
  const [owes, latest] = hasPermission(user, 'receivables.view') ? await Promise.all([owedBy(db, c.id), companyToday().then(today => invoiceList({ q: '', customerId: c.id, view: 'all', today, page: 1, size: 6 }))]) : [null, null]
  const fact = (label: string, value: React.ReactNode) => value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null
  const seesOrders = hasPermission(user, 'orders.view'), [quotes, orders, invoices] = await Promise.all([...(['QUOTE', 'ORDER'] as const).map(kind => (seesOrders ? db.salesOrder.count({ where: { userId: c.id, kind } }) : 0)), owes ? db.customerInvoice.count({ where: { userId: c.id, voidedAt: null } }) : 0])
  const actions = <>{owes && hasPermission(user, 'receivables.manage') && c.active && <Link className="btn btn-main" href={`/admin/invoices/new?customer=${c.id}`}>{t('invoices.add')}</Link>}{hasPermission(user, 'orders.manage') && c.active && <Link className="btn" href={`/admin/orders/new?customer=${c.id}`}>{t('orders.add')}</Link>}
      {canEdit && <CustomerActions customer={{ id: c.id, code: c.code, name: c.name, contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', vatNumber: c.vatNumber ?? '', language, notes: c.notes ?? '', active: c.active, priceListId: c.priceListId ?? '', salespersonId: c.salespersonId ?? '', groups: c.groups.map(g => g.tag.value) }} choices={{ people, groups: groups.map(g => g.value), lists: lists.map(l => ({ id: l.id, name: l.name })), canGroup: hasPermission(user, 'customerTags.manage'), canList }} />}</>
  return <RecordPage title={<><h1><bdi>{c.name}</bdi></h1>{!c.active && <span className="pill">{t('locations.offState')}</span>}</>} sub={<span className="ltr">{c.code}</span>} actions={actions} shortcuts={[seesOrders && sees(user, 'quotes') && { label: t('page.quotes'), value: quotes, href: `/admin/quotes?view=all&customer=${c.id}` }, seesOrders && { label: t('page.orders'), value: orders, href: `/admin/orders?view=all&customer=${c.id}` }, owes && { label: t('page.invoices'), value: invoices, href: `/admin/invoices?view=all&customer=${c.id}` }, owes && { label: t('statement.title'), value: formatMoney(owes.owed - owes.ahead, locale), href: `/admin/receivables/${c.id}` }]}>
    <div className="editor"><div>
    {owes && <section className="card"><h2>{t('customers.account')}</h2><p>{owes.owed ? t('receivables.owes', { amount: formatMoney(owes.owed, locale) }) : owes.ahead ? t('receivables.ahead', { amount: formatMoney(owes.ahead, locale) }) : t('statement.even')}</p></section>}
      {latest && latest.rows.length > 0 && <section className="card"><div className="row spread"><h2>{t('page.invoices')}</h2><Link href={`/admin/invoices?view=all&customer=${c.id}`}>{t('customers.invoices.all')}</Link></div><div className="table-wrap"><table><thead><tr><th>{t('invoices.invoice')}</th><th>{t('invoices.issued')}</th><th className="num">{t('purchases.total')}</th><th className="num">{t('invoices.left')}</th><th>{t('common.status')}</th></tr></thead><tbody>{latest.rows.map(r => <tr key={r.id}><td><Link className="ltr" href={`/admin/invoices/${r.id}`}>{r.number}</Link></td><td>{formatDay(r.issuedOn, locale)}</td><td className="num">{formatMoney(r.total, locale)}</td><td className="num">{formatMoney(r.status === 'VOID' ? 0 : r.total - r.paid, locale)}</td><td><span className={BILL_PILL[r.status]}>{t(`bills.status.${r.status}`)}</span></td></tr>)}</tbody></table></div></section>}
    {seesPrices && <section className="card"><h2>{t('customers.prices')}</h2><p>{list ? t(list.own ? 'customers.prices.own' : 'customers.prices.group', { name: list.name }) : t('customers.prices.normal')} {list && <Link href={`/admin/price-lists/${list.id}`}>{t('customers.prices.see')}</Link>}</p><PriceCheck customerId={c.id} /></section>}
    {seesPoints && (company.tillPoints || moves.length > 0) && <section className="card" id="points"><div className="row spread"><h2>{t('page.points')}</h2>{company.tillPoints && hasPermission(user, 'loyalty.manage') && <ChangePoints customerId={c.id} left={points} />}</div><p>{t('points.has', { points: points.toLocaleString('en-US'), amount: formatMoney(points, locale) })}</p>
      {moves.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('points.what')}</th><th className="num">{t('points.count')}</th></tr></thead><tbody>{moves.map(m => <tr key={m.id}><td>{formatDateTime(m.at, locale, company.timeZone)}</td><td>{t(`points.type.${m.type}`)}{m.number && <>{' '}{hasPermission(user, 'pos.sell') || owes ? <Link className="ltr" href={`/admin/till/sales/${m.saleId}`}>{m.number}</Link> : <span className="ltr">{m.number}</span>}</>}{m.reason && <div className="muted"><bdi>{m.reason}</bdi></div>}</td><td className="num"><span className="ltr">{m.points > 0 ? `+${m.points.toLocaleString('en-US')}` : m.points.toLocaleString('en-US')}</span></td></tr>)}</tbody></table></div>}</section>}
    </div><div>
    <section className="card"><h2>{t('products.details')}</h2><dl className="facts">{fact(t('common.phone'), c.phone && <a className="ltr" href={`tel:${c.phoneKey ? `+${c.phoneKey}` : c.phone}`}>{c.phone}</a>)}{fact(t('customers.contact'), c.contact && <bdi>{c.contact}</bdi>)}{fact(t('common.email'), c.email && <a className="ltr" href={`mailto:${c.email}`}>{c.email}</a>)}{fact(t('company.vatNumber'), c.vatNumber && <span className="ltr">{c.vatNumber}</span>)}
      {fact(t('customers.language'), LANGUAGE_NAMES[language])}{fact(t('people.one'), c.salesperson && <bdi>{c.salesperson.name}</bdi>)}{fact(t('customers.groups'), c.groups.length ? c.groups.map((g, i) => <span key={g.tag.id}>{i > 0 && t('common.comma')}<bdi>{g.tag.value}</bdi></span>) : null)}{fact(t('suppliers.notes'), c.notes && <bdi>{c.notes}</bdi>)}</dl></section>
    <Addresses customerId={c.id} canEdit={canEdit} rows={c.addresses.map(a => ({ id: a.id, label: a.label ?? '', name: a.name ?? '', phone: a.phone ?? '', line1: a.line1, line2: a.line2 ?? '', city: a.city, region: a.region ?? '', notes: a.notes ?? '', isDefault: a.isDefault }))} />
    <History about={[{ entity: 'Customer', id: c.id }]} />
    </div></div>
  </RecordPage>
}
