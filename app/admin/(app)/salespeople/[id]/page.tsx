import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { RecordPage } from '@/components/record'
import { companyToday, readDay } from '@/lib/batches'
import { rangeOf } from '@/lib/date-range'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { ITS_PEOPLE, hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { sellerPage, sellers } from '@/lib/salespeople-server'
import { HandOverButton, SalespersonButton } from '../forms'

export async function generateMetadata() { return { title: (await getI18n()).t('people.one') } }
export default async function SalespersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string; page?: string }> }) {
  const user = await pageUser('salespeople.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { id } = await params, query = await searchParams, today = await companyToday(), { from, to } = rangeOf(query, today), x = await sellerPage(id, from, to, Math.trunc(Number(query.page)) || 1)
  if (!x) notFound()
  const { row } = x, canEdit = hasPermission(user, 'salespeople.manage'), [users, others] = canEdit ? await Promise.all([db.user.findMany({ where: { ...ITS_PEOPLE, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }), sellers()]) : [[], []], money = (n: number) => formatMoney(n, locale), base = `/admin/salespeople/${id}`, link = (page: number) => `${base}?from=${from}&to=${to}&page=${page}`
  const opens = { sale: hasPermission(user, 'pos.sell'), return: hasPermission(user, 'pos.sell'), invoice: hasPermission(user, 'receivables.view'), credit: hasPermission(user, 'receivables.view') }, PATH = { sale: '/admin/till/sales/', return: '/admin/till/sales/', invoice: '/admin/invoices/', credit: '/admin/credit-notes/' }
  const actions = canEdit && <><SalespersonButton users={users} row={{ id, name: row.name, phone: row.phone ?? '', userId: row.userId ?? '', commission: row.commissionBps / 100, active: row.active }} /><HandOverButton from={{ id, name: row.name }} others={others.filter(o => o.id !== id).map(o => ({ id: o.id, name: o.name }))} today={today} /></>
  return <RecordPage title={<><h1><bdi>{row.name}</bdi></h1>{!row.active && <span className="pill">{t('locations.offState')}</span>}</>} sub={<>{row.phone && <><a className="ltr" href={`tel:${row.phone}`}>{row.phone}</a>{' \u00b7 '}</>}{t('people.commission.is', { percent: row.commissionBps / 100 })}</>} actions={actions} about={[{ entity: 'Salesperson', id }]} shortcuts={[{ label: t('people.customers'), value: row.customers }, { label: t('people.net'), value: money(row.sold - row.back) }, { label: t('people.earned'), value: money(row.commission) }]}>
    <section className="list"><Filters action={base}><div className="field"><label htmlFor="from">{t('coupons.from')}</label><input id="from" name="from" type="date" defaultValue={from} /></div><div className="field"><label htmlFor="to">{t('coupons.to')}</label><input id="to" name="to" type="date" defaultValue={to} /></div><button className="btn">{t('people.show')}</button></Filters>
      {x.moves.length ? <div className="table-wrap"><table><thead><tr><th>{t('people.what')}</th><th>{t('common.date')}</th><th>{t('invoices.customer')}</th><th className="num">{t('people.net')}</th><th className="num">{t('people.commission.now')}</th></tr></thead><tbody>{x.moves.map(m => <tr key={m.kind + m.number}><td>{t(`people.kind.${m.kind}`)}{' '}{opens[m.kind] ? <Link className="ltr" href={PATH[m.kind] + m.id}>{m.number}</Link> : <span className="ltr">{m.number}</span>}</td><td>{formatDay(readDay(m.at)!, locale)}</td><td>{m.customer ? <bdi>{m.customer}</bdi> : '\u2013'}</td><td className="num">{money(m.net)}</td><td className="num ltr">{`${m.bps / 100}%`}</td></tr>)}</tbody></table></div> : <p className="card">{t('people.none')}</p>}
      {x.pages > 1 && <nav className="pager" aria-label={t('activity.page', { page: x.page, pages: x.pages })}>{x.page > 1 && <Link className="btn" href={link(x.page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page: x.page, pages: x.pages })}</span>{x.page < x.pages && <Link className="btn" href={link(x.page + 1)}>{t('common.next')}</Link>}</nav>}<p className="said muted">{t('people.how')}</p></section>
  </RecordPage>
}
