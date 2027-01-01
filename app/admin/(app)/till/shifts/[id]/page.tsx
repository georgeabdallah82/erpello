import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { lbpText } from '@/lib/receivables'
import { TENDERS, type Movement } from '@/lib/till'
import { approvers, currentRate, shiftPage } from '@/lib/till-server'
import { CashButton, CloseButton } from '../../drawer'
import { RecordPage } from '@/components/record'
import { stepsOf } from '@/lib/steps'

export async function generateMetadata() { return { title: (await getI18n()).t('till.shift') } }
export default async function ShiftPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('pos.sell')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), x = await shiftPage((await params).id), manages = hasPermission(user, 'pos.approve')
  if (!x || (x.shift.cashierId !== user.id && !manages)) notFound()
  const { shift, figures: f, who } = x, [rate, managers, { timeZone }] = await Promise.all([currentRate(), approvers(), getCompanyProfile()]), open = shift.status === 'OPEN', mine = shift.cashierId === user.id
  const money = (n: number) => <span className="ltr">{formatMoney(n, locale)}</span>, when = (d: Date) => formatDateTime(d, locale, timeZone), net = f.sales.total - f.returns.total, gifts = Object.keys(f.cards).length > 0
  // A cashier counts without knowing what there should be.
  const shows = !open || manages, usd = open ? f.usd : shift.expectedUsd!, lbp = open ? f.lbp : shift.expectedLbp!
  const actions = <>{open && mine && <><Link className="btn" href="/admin/till">{t('page.till')}</Link><CashButton managers={managers} rate={rate} /></>}{open && (mine || manages) && <CloseButton shiftId={shift.id} managers={managers} rate={rate} />}</>
  return <RecordPage title={<><h1>{t('till.shift')} <span className="ltr">{shift.number}</span></h1><span className={open ? 'pill pill-ok' : 'pill'}>{t(open ? 'till.isOpen' : 'till.isClosed')}</span></>} sub={<><bdi>{shift.register.name}</bdi> · <bdi>{shift.register.location.name}</bdi> · <bdi>{who.get(shift.cashierId)}</bdi></>} actions={actions} about={[{ entity: 'PosShift', id: shift.id }]} steps={stepsOf([{ at: 'OPEN', label: t('till.isOpen') }, { at: 'CLOSED', label: t('till.isClosed') }], shift.status)} shortcuts={[{ label: t('till.salesCount'), value: f.sales.count, href: `/admin/till/sales?shift=${shift.id}` }, f.returns.count > 0 && { label: t('till.returns'), value: f.returns.count }]}>
    <section className="card"><dl className="facts"><div><dt>{t('till.opened')}</dt><dd>{when(shift.openedAt)}</dd></div>{shift.closedAt && <div><dt>{t('till.closed')}</dt><dd>{when(shift.closedAt)}{shift.closedById !== shift.cashierId && <> · <bdi>{who.get(shift.closedById ?? '')}</bdi></>}</dd></div>}<div><dt>{t('till.salesCount')}</dt><dd><Link href={`/admin/till/sales?shift=${shift.id}`}>{f.sales.count}</Link></dd></div>{shift.closeApprovedById && <div><dt>{t('till.approvedBy')}</dt><dd><bdi>{who.get(shift.closeApprovedById)}</bdi></dd></div>}{shift.closeNote && <div><dt>{t('till.note')}</dt><dd><bdi>{shift.closeNote}</bdi></dd></div>}</dl></section>
    <div className="halves"><section className="card"><h2>{t('till.sold')}</h2><div className="table-wrap"><table><tbody>
        <tr><th scope="row">{t('page.tillSales')}</th><td className="num">{money(f.sales.total)}</td></tr>{f.sales.discount > 0 && <tr><th scope="row">{t('till.discountsIn')}</th><td className="num">{money(f.sales.discount)}</td></tr>}{f.returns.count > 0 && <tr><th scope="row">{t('till.returns')}</th><td className="num">{money(-f.returns.total)}</td></tr>}</tbody>
        <tfoot><tr><th scope="row">{t('till.net')}</th><td className="num">{money(net)}</td></tr></tfoot></table></div></section>
      {shows && <section className="card"><h2>{t('till.how')}</h2><div className="table-wrap"><table className="tight"><thead><tr><th>{t('bills.method')}</th><th className="num">{t('till.sale')}</th><th className="num">{t('till.returns')}</th><th className="num">{t('till.paid')}</th>{gifts && <th className="num">{t('gifts.sold')}</th>}</tr></thead><tbody>{[...TENDERS, 'EXCHANGE' as const].filter(m => f.by[m] || f.back[m] || f.accounts[m] || f.cards[m]).map(m => <tr key={m}><td>{t(`till.method.${m}`)}</td><td className="num">{money(f.by[m] ?? 0)}</td><td className="num">{money(f.back[m] ?? 0)}</td><td className="num">{money(f.accounts[m] ?? 0)}</td>{gifts && <td className="num">{money(f.cards[m] ?? 0)}</td>}</tr>)}</tbody></table></div></section>}</div>
    {shows && <section className="card"><h2>{t('till.drawer')}</h2><div className="table-wrap"><table><thead><tr><th aria-label={t('till.drawer')} /><th className="num">{t('till.inDollars')}</th><th className="num">{t('till.inPounds')}</th></tr></thead><tbody><tr><th scope="row">{t('till.start')}</th><td className="num">{money(shift.openingUsd)}</td><td className="num ltr">{lbpText(shift.openingLbp)}</td></tr><tr><th scope="row">{t('till.expected')}</th><td className="num">{money(usd)}</td><td className="num ltr">{lbpText(lbp)}</td></tr>
        {!open && <><tr><th scope="row">{t('till.counted')}</th><td className="num">{money(shift.countedUsd!)}</td><td className="num ltr">{lbpText(shift.countedLbp!)}</td></tr><tr><th scope="row">{t('till.difference')}</th><td className="num">{money(shift.countedUsd! - usd)}</td><td className="num ltr">{lbpText(shift.countedLbp! - lbp)}</td></tr></>}</tbody></table></div>
      {!open && <p className={shift.difference! < 0 ? 'note note-bad' : 'note'}>{shift.difference ? t(shift.difference < 0 ? 'till.wasShort' : 'till.wasOver', { amount: formatMoney(Math.abs(shift.difference), locale) }) : t('till.wasExact')}</p>}</section>}
    {shift.movements.length > 0 && <section className="card"><h2>{t('till.cash')}</h2><div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('till.cash.what')}</th><th>{t('bills.why')}</th><th>{t('till.approvedBy')}</th><th className="num">{t('bills.amount')}</th></tr></thead><tbody>{shift.movements.map(m => <tr key={m.id}><td>{when(m.createdAt)}</td><td>{t(`till.move.${m.type as Movement}`)}</td><td><bdi>{m.reason}</bdi></td><td>{m.approvedById ? <bdi>{who.get(m.approvedById)}</bdi> : '–'}</td><td className="num">{m.currency === 'LBP' ? <span className="ltr">{lbpText(m.amount)}</span> : money(m.amount)}</td></tr>)}</tbody></table></div></section>}
    {shift.returns.length > 0 && <section className="card"><h2>{t('till.returns')}</h2><div className="table-wrap"><table><thead><tr><th>{t('till.return')}</th><th>{t('till.sale')}</th><th>{t('common.date')}</th><th>{t('bills.why')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{shift.returns.map(r => <tr key={r.id}><td className="ltr">{r.number}</td><td><Link className="ltr" href={`/admin/till/sales/${r.orderId}`}>{r.order.orderNumber}</Link></td><td>{when(r.createdAt)}</td><td><bdi>{r.reason}</bdi></td><td className="num">{money(r.refundAmount)}</td></tr>)}</tbody></table></div></section>}
  </RecordPage>
}
