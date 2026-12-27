import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Paper, sayTo, type Say } from '@/components/paper'
import { PrintSheet } from '@/components/print-sheet'
import { RecordPage } from '@/components/record'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { db } from '@/lib/prisma'

export async function generateMetadata() { return { title: (await getI18n()).t('debits.note') } }
export default async function SupplierDebitPage({ params }: { params: Promise<{ id: string }> }) {
  if (!await pageUser('payables.view')) return <Denied />
  const say = await getI18n(), { t, locale } = say, { id } = await params, [x, company] = await Promise.all([db.supplierReturn.findUnique({ where: { id }, include: { supplier: true, bill: { select: { id: true, number: true, reference: true, lines: { select: { id: true, measure: true } } } }, lines: true } }), getCompanyProfile()])
  if (!x) notFound()
  const { supplier } = x, theirs = sayTo({ language: supplier.language ?? 'en' }), measure = new Map(x.bill.lines.map(l => [l.id, l.measure]))
  const body = ({ t, locale }: Say) => <>{x.lines.length > 0 && <table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('stock.quantity')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{x.lines.map(l => <tr key={l.id}><td><bdi>{l.description}</bdi></td><td className="num">{qty(t, l.quantity, measure.get(l.billLineId) ?? 'PIECE')}</td><td className="num">{formatMoney(l.total, locale)}</td></tr>)}</tbody></table>}
    <dl className="totals">{x.vatAmount > 0 && <><div><dt>{t('invoices.net')}</dt><dd>{formatMoney(x.total - x.vatAmount, locale)}</dd></div><div><dt>{t('purchases.vat')}</dt><dd>{formatMoney(x.vatAmount, locale)}</dd></div></>}<div><dt>{t('purchases.total')}</dt><dd>{formatMoney(x.total, locale)}</dd></div></dl></>
  return <RecordPage title={<h1>{t(x.kind === 'GOODS' ? 'debits.goods' : 'debits.note')} <span className="ltr">{x.number}</span></h1>} sub={<Link href={`/admin/payables/${supplier.id}`}><bdi>{supplier.name}</bdi></Link>} about={[{ entity: 'SupplierReturn', id: x.id }]} shortcuts={[{ label: t('bills.bill'), value: <span className="ltr">{x.bill.number}</span>, href: `/admin/bills/${x.bill.id}` }]}
    actions={<PrintSheet><Paper kind={x.kind === 'GOODS' ? undefined : 'supplierDebit'} company={company} say={theirs} title={theirs.t('debits.note')} number={x.number} days={[[theirs.t('common.date'), x.issuedOn], [theirs.t('credits.for'), x.bill.reference ? `${x.bill.reference} (${x.bill.number})` : x.bill.number]]} customer={{ name: supplier.name, phone: supplier.phone, language: theirs.locale, addresses: supplier.address ? [{ line1: supplier.address, line2: null, city: '' }] : [] }}><p><bdi>{x.reason}</bdi></p>{body(theirs)}</Paper></PrintSheet>}>
    <section className="card"><dl className="facts"><div><dt>{t('common.date')}</dt><dd>{formatDay(x.issuedOn, locale)}</dd></div><div><dt>{t('bills.why')}</dt><dd><bdi>{x.reason}</bdi></dd></div>{x.refundAmount > 0 && <div><dt>{t('bills.refund')}</dt><dd>{formatMoney(x.refundAmount, locale)}</dd></div>}</dl>{x.lines.length > 0 ? <div className="table-wrap">{body(say)}</div> : body(say)}</section>
  </RecordPage>
}
