import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { Paper, sayTo, type Say } from '@/components/paper'
import { PrintSheet } from '@/components/print-sheet'
import { companyToday, day, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { addDays } from '@/lib/payables'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { lbpText, type AccountRow, type ReceiveMethod } from '@/lib/receivables'
import { customerStatement, lastRate, owedBy } from '@/lib/receivables-server'
import { VoidButton } from '../../bills/actions'
import { ReceiveButton, TermsButton, WriteOffButton } from '../../invoices/actions'

const KINDS = ['CHARGE', 'PAYMENT', 'CREDIT_NOTE', 'PAYOUT', 'WRITE_OFF', 'REFUND'] as const
const typed = (raw: string | undefined, otherwise: string) => { try { return readDay(raw) ?? readDay(otherwise)! } catch { return readDay(otherwise)! } }
export async function generateMetadata() { return { title: (await getI18n()).t('statement.title') } }
export default async function CustomerStatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await pageUser('receivables.view')
  if (!user) return <Denied />
  const say = await getI18n(), { t, locale } = say, query = await searchParams, { id } = await params, [customer, today, company, rate] = await Promise.all([db.customer.findUnique({ where: { id }, include: { account: true, addresses: { where: { isDefault: true }, take: 1 } } }), companyToday(), getCompanyProfile(), lastRate()])
  if (!customer) notFound()
  const to = typed(query.to, today), from = typed(query.from, addDays(today, -90)), [s, { owed, ahead }] = await Promise.all([customerStatement(customer.id, from, to), owedBy(db, customer.id)]), canEdit = hasPermission(user, 'receivables.manage'), money = (n: number) => formatMoney(n, locale), who = { id: customer.id, name: customer.name }, theirs = sayTo(customer), days = customer.account?.termsDays ?? 0, limit = customer.account?.creditLimit ?? 0
  const path = (l: AccountRow) => (l.type === 'PAYMENT' ? `/admin/receipts/${l.id}` : l.invoiceId ? `/admin/invoices/${l.invoiceId}` : l.saleId ? `/admin/till/sales/${l.saleId}` : null)
  // On paper what was voided is left out: it never counted.
  const table = ({ t, locale }: Say, print: boolean) => { const money = (n: number) => formatMoney(n, locale); return <table><thead><tr><th>{t('common.date')}</th><th>{t('statement.what')}</th><th className="num">{t('statement.charged')}</th><th className="num">{t('invoices.paid')}</th><th className="num">{t('statement.balance')}</th>{!print && canEdit && <th aria-label={t('bills.void')} />}</tr></thead>
    <tbody><tr><td>{formatDay(from, locale)}</td><td>{t('statement.before')}</td><td /><td /><td className="num"><span className="ltr">{money(s.opening)}</span></td>{!print && canEdit && <td />}</tr>{s.lines.filter(l => !print || !l.voided).map(l => { const kind = KINDS.find(k => k === l.type), href = print ? null : path(l); return <tr key={l.id} className={l.voided ? 'voided' : undefined}><td>{formatDay(new Date(`${l.day}T00:00:00Z`), locale)}</td>
      <td>{t(l.debit ? 'debits.note' : kind ? `statement.kind.${kind}` : 'statement.kind.other')} {href ? <Link href={href} className="ltr">{l.number}</Link> : <span className="ltr">{l.number}</span>}{l.type === 'PAYMENT' && l.method && <span className="muted"> · {t(`bills.method.${l.method as ReceiveMethod}`)}{l.lbp !== null && l.rate !== null && <span className="ltr"> {`${lbpText(l.lbp)} / ${l.rate.toLocaleString('en-US')}`}</span>}</span>}{l.reference && <span className="muted"> · <bdi>{l.reference}</bdi></span>}{l.note && <div className="muted"><bdi>{l.note}</bdi></div>}{l.voided && <div className="muted">{t('bills.voided', { reason: l.voidReason ?? '' })}</div>}</td>
      <td className="num">{l.amount > 0 && <span className="amount">{money(l.amount)}</span>}</td><td className="num">{l.amount < 0 && <span className="amount">{money(-l.amount)}</span>}</td><td className="num"><span className="ltr">{money(l.balance)}</span></td>
      {!print && canEdit && <td className="actions">{(l.type === 'PAYMENT' || l.type === 'WRITE_OFF') && !l.voided && <VoidButton url={`/api/admin/customer-payments/${l.id}`} name={l.number ?? ''} body={t('bills.void.payment')} />}</td>}</tr> })}</tbody>
    <tfoot><tr><th colSpan={2}>{t('statement.after', { day: formatDay(to, locale) })}</th><td className="num">{money(s.charged)}</td><td className="num">{money(s.paid)}</td><td className="num"><span className="ltr">{money(s.closing)}</span></td>{!print && canEdit && <td />}</tr></tfoot></table> }
  return <><div className="page-head"><div><h1><bdi>{customer.name}</bdi></h1><p>{owed ? t('receivables.owes', { amount: money(owed) }) : ahead ? t('receivables.ahead', { amount: money(ahead) }) : t('statement.even')} {t('terms.now', { days })}{limit > 0 && <> {t('terms.now.limit', { amount: money(limit) })}</>}</p></div><div className="row">{canEdit && <ReceiveButton customer={who} owed={owed} today={today} rate={rate} />}{canEdit && <Link className="btn" href={`/admin/invoices/new?customer=${customer.id}`}>{t('invoices.add')}</Link>}<Link className="btn" href={`/admin/invoices?view=all&customer=${customer.id}`}>{t('page.invoices')}</Link></div></div>
    <Filters action={`/admin/receivables/${customer.id}`}><div className="field"><label htmlFor="from">{t('entries.from')}</label><input id="from" name="from" type="date" defaultValue={day(from)} /></div><div className="field"><label htmlFor="to">{t('entries.to')}</label><input id="to" name="to" type="date" defaultValue={day(to)} /></div><button className="btn">{t('entries.show')}</button>
      <PrintSheet><Paper company={company} customer={customer} say={theirs} title={theirs.t('statement.title')} days={[[theirs.t('entries.from'), from], [theirs.t('entries.to'), to]]} note={company.invoiceNote}>{table(theirs, true)}</Paper></PrintSheet></Filters>
    <div className="table-wrap">{table(say, false)}</div><p className="muted">{t('receivables.hint')}</p>
    {canEdit && <div className="row"><TermsButton customer={who} days={days} limit={limit} />{owed > 0 && <WriteOffButton customer={who} owed={owed} />}</div>}</>
}
