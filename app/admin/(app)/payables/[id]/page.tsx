import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { PrintSheet } from '@/components/print-sheet'
import { companyToday, day, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { addDays, type PaymentMethod } from '@/lib/payables'
import { balanceOf, supplierStatement } from '@/lib/payables-server'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { PayButton, VoidButton } from '../../bills/actions'

const typed = (raw: string | undefined, otherwise: string) => { try { return readDay(raw) ?? readDay(otherwise)! } catch { return readDay(otherwise)! } }
export async function generateMetadata() { return { title: (await getI18n()).t('statement.title') } }
export default async function StatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await pageUser('payables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, { id } = await params, [supplier, today, company] = await Promise.all([db.supplier.findUnique({ where: { id } }), companyToday(), getCompanyProfile()])
  if (!supplier) notFound()
  const to = typed(query.to, today), from = typed(query.from, addDays(today, -90)), [s, { owed, ahead }] = await Promise.all([supplierStatement(supplier.id, from, to), balanceOf(db, supplier.id)]), canEdit = hasPermission(user, 'payables.manage'), money = (n: number) => formatMoney(n, locale)
  const table = (print: boolean) => <table><thead><tr><th>{t('common.date')}</th><th>{t('statement.what')}</th><th className="num">{t('statement.billed')}</th><th className="num">{t('bills.paid')}</th><th className="num">{t('statement.balance')}</th>{!print && canEdit && <th aria-label={t('bills.void')} />}</tr></thead>
    <tbody><tr><td>{formatDay(from, locale)}</td><td>{t('statement.before')}</td><td /><td /><td className="num"><span className="ltr">{money(s.opening)}</span></td>{!print && canEdit && <td />}</tr>{s.lines.map(l => <tr key={l.kind + l.id} className={l.voided ? 'voided' : undefined}><td>{formatDay(new Date(`${l.day}T00:00:00Z`), locale)}</td>
      <td>{t(l.kind === 'BILL' ? 'bills.bill' : 'bills.payment')} {!print && l.billId ? <Link href={`/admin/bills/${l.billId}`} className="ltr">{l.number}</Link> : <span className="ltr">{l.number}</span>}{l.method && <span className="muted"> · {t(`bills.method.${l.method as PaymentMethod | 'RETURN'}`)}</span>}{l.reference && <span className="muted"> · <bdi>{l.reference}</bdi></span>}{l.voided && <div className="muted">{t('bills.voided', { reason: l.voidReason ?? '' })}</div>}</td>
      <td className="num">{l.kind === 'BILL' && <span className="amount">{money(l.amount)}</span>}</td><td className="num">{l.kind === 'PAYMENT' && <span className="amount">{money(l.amount)}</span>}</td><td className="num"><span className="ltr">{money(l.balance)}</span></td>
      {!print && canEdit && <td className="actions">{l.kind === 'PAYMENT' && !l.voided && l.method !== 'RETURN' && <VoidButton url={`/api/admin/supplier-payments/${l.id}`} name={l.number} body={t('bills.void.payment')} />}</td>}</tr>)}</tbody>
    <tfoot><tr><th colSpan={2}>{t('statement.after', { day: formatDay(to, locale) })}</th><td className="num">{money(s.billed)}</td><td className="num">{money(s.paid)}</td><td className="num"><span className="ltr">{money(s.closing)}</span></td>{!print && canEdit && <td />}</tr></tfoot></table>
  return <><div className="page-head"><div><h1><bdi>{supplier.name}</bdi></h1><p>{owed ? t('statement.owed', { amount: money(owed) }) : ahead ? t('statement.ahead', { amount: money(ahead) }) : t('statement.even')}</p></div><div className="row">{canEdit && <PayButton supplier={{ id: supplier.id, name: supplier.name }} owed={owed} today={today} />}<Link className="btn" href={`/admin/bills?view=all&supplier=${supplier.id}`}>{t('page.bills')}</Link></div></div>
    <Filters action={`/admin/payables/${supplier.id}`}><div className="field"><label htmlFor="from">{t('entries.from')}</label><input id="from" name="from" type="date" defaultValue={day(from)} /></div><div className="field"><label htmlFor="to">{t('entries.to')}</label><input id="to" name="to" type="date" defaultValue={day(to)} /></div><button className="btn">{t('entries.show')}</button>
      <PrintSheet><article className="paper"><header><div><strong><bdi>{company.name}</bdi></strong>{company.address && <span><bdi>{company.address}</bdi></span>}{company.phone && <span className="ltr">{company.phone}</span>}</div><div><strong className="paper-title">{t('statement.title')}</strong><span><bdi>{supplier.name}</bdi></span><span>{`${formatDay(from, locale)} – ${formatDay(to, locale)}`}</span></div></header>{table(true)}</article></PrintSheet></Filters>
    <div className="table-wrap">{table(false)}</div><p className="muted">{t('statement.hint')}</p></>
}
