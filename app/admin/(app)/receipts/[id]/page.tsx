import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Paper, sayTo } from '@/components/paper'
import { PrintSheet } from '@/components/print-sheet'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { db } from '@/lib/prisma'
import { hasPermission } from '@/lib/permissions'
import { lbpText, type ReceiveMethod } from '@/lib/receivables'
import { VoidButton } from '../../bills/actions'
import { RecordPage } from '@/components/record'

export async function generateMetadata() { return { title: (await getI18n()).t('receive.receipt') } }
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('receivables.view') ?? await pageUser('pos.sell')
  if (!user) return <Denied />
  const say = await getI18n(), { t, locale } = say, p = await db.customerAccountEntry.findUnique({ where: { id: (await params).id }, include: { invoice: { select: { number: true } }, customer: { include: { addresses: { where: { isDefault: true }, take: 1 } } } } })
  if (!p || p.type !== 'PAYMENT') notFound()
  const company = await getCompanyProfile(), theirs = sayTo(p.customer), number = p.number ?? ''
  const facts = (s: typeof say, link: boolean) => <dl className="facts"><div><dt>{s.t('bills.amount')}</dt><dd><strong>{formatMoney(-p.amount, s.locale)}</strong></dd></div><div><dt>{s.t('bills.method')}</dt><dd>{s.t(`bills.method.${p.method as ReceiveMethod}`)}</dd></div>{p.lbp && p.rate && <><div><dt>{s.t('receive.lbp')}</dt><dd className="ltr">{lbpText(p.lbp)}</dd></div><div><dt>{s.t('invoices.rateUsed')}</dt><dd className="ltr">{lbpText(p.rate)}</dd></div></>}{p.invoice && <div><dt>{s.t('credits.for')}</dt><dd>{link ? <Link className="ltr" href={`/admin/invoices/${p.invoiceId}`}>{p.invoice.number}</Link> : <span className="ltr">{p.invoice.number}</span>}</dd></div>}{p.reference && <div><dt>{s.t('receive.reference')}</dt><dd><bdi>{p.reference}</bdi></dd></div>}</dl>
  const actions = <>{!p.voidedAt && <PrintSheet><Paper kind="customerPayment" company={company} customer={p.customer} say={theirs} title={theirs.t('receive.receipt')} number={number} days={[[theirs.t('common.date'), p.onDay]]}>{facts(theirs, false)}</Paper></PrintSheet>}{!p.voidedAt && hasPermission(user, 'receivables.manage') && <VoidButton url={`/api/admin/customer-payments/${p.id}`} name={number} body={t('bills.void.payment')} />}</>
  return <RecordPage title={<h1>{t('receive.receipt')} <span className="ltr">{number}</span></h1>} sub={<><Link href={`/admin/receivables/${p.userId}`}><bdi>{p.customer.name}</bdi></Link> · {formatDay(p.onDay, locale)}</>} actions={actions} about={[{ entity: 'CustomerAccountEntry', id: p.id }]} shortcuts={[!!p.invoice && !!p.invoiceId && hasPermission(user, 'receivables.view') && { label: t('invoices.invoice'), value: <span className="ltr">{p.invoice.number}</span>, href: `/admin/invoices/${p.invoiceId}` }, { label: t('bills.amount'), value: formatMoney(-p.amount, locale) }]}>
    {p.voidedAt && <p className="note note-bad">{t('bills.voided', { reason: p.voidReason ?? '' })}</p>}<section className="card">{facts(say, true)}</section>
  </RecordPage>
}
