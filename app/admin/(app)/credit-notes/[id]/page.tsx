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
import { type ReceiveMethod } from '@/lib/receivables'
import { Lines, Totals } from '../../invoices/parts'
import { RecordPage } from '@/components/record'

export async function generateMetadata() { return { title: (await getI18n()).t('credits.note') } }
export default async function CreditNotePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('receivables.view')
  if (!user) return <Denied />
  const say = await getI18n(), { t, locale } = say, note = await db.creditNote.findUnique({ where: { id: (await params).id }, include: { lines: true, location: { select: { name: true } }, invoice: { include: { customer: { include: { addresses: { where: { isDefault: true }, take: 1 } } } } } } })
  if (!note) notFound()
  const company = await getCompanyProfile(), theirs = sayTo(note.invoice.customer), vat = note.vatAmount > 0, sums = { total: note.total, vat: note.vatAmount, vatBps: note.vatBps, lines: note.lines, included: note.invoice.vatIncluded, rate: note.invoice.lbpRate }
  const actions = <><PrintSheet><Paper kind="creditNote" company={company} customer={note.invoice.customer} say={theirs} title={theirs.t('credits.note')} number={note.number} days={[[theirs.t('common.date'), note.issuedOn], [theirs.t('credits.for'), note.invoice.number]]}><p><bdi>{note.reason}</bdi></p><Lines lines={note.lines} say={theirs} vat={vat} /><Totals {...sums} say={theirs} /></Paper></PrintSheet></>
  return <RecordPage title={<><h1>{t('credits.note')} <span className="ltr">{note.number}</span></h1></>} sub={<><Link href={`/admin/receivables/${note.userId}`}><bdi>{note.invoice.customer.name}</bdi></Link></>} actions={actions} about={[{ entity: 'CreditNote', id: note.id }]} shortcuts={[{ label: t('invoices.invoice'), value: <span className="ltr">{note.invoice.number}</span>, href: `/admin/invoices/${note.invoiceId}` }]}>    <section className="card"><dl className="facts"><div><dt>{t('common.date')}</dt><dd>{formatDay(note.issuedOn, locale)}</dd></div><div><dt>{t('credits.for')}</dt><dd><Link className="ltr" href={`/admin/invoices/${note.invoiceId}`}>{note.invoice.number}</Link></dd></div><div><dt>{t('bills.why')}</dt><dd><bdi>{note.reason}</bdi></dd></div>{note.location && <div><dt>{t('credits.backTo')}</dt><dd><bdi>{note.location.name}</bdi></dd></div>}{note.payoutAmount > 0 && <div><dt>{t('credits.payout')}</dt><dd>{formatMoney(note.payoutAmount, locale)} <span className="muted">{t(`bills.method.${note.payoutMethod as ReceiveMethod}`)}</span></dd></div>}</dl>
      <div className="table-wrap"><Lines lines={note.lines} say={say} vat={vat} /></div><Totals {...sums} say={say} /></section>  </RecordPage>
}
