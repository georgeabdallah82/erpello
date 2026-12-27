import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { companyToday } from '@/lib/batches'
import { rangeOf } from '@/lib/date-range'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { ITS_PEOPLE, hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { sellerList } from '@/lib/salespeople-server'
import { SalespersonButton } from './forms'

export async function generateMetadata() { return { title: (await getI18n()).t('page.salespeople') } }
export default async function SalespeoplePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await pageUser('salespeople.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { from, to } = rangeOf(await searchParams, await companyToday()), canEdit = hasPermission(user, 'salespeople.manage'), [rows, users] = await Promise.all([sellerList(from, to), canEdit ? db.user.findMany({ where: { ...ITS_PEOPLE, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }) : []]), money = (n: number) => formatMoney(n, locale), sum = (k: 'sold' | 'back' | 'commission') => rows.reduce((n, r) => n + r[k], 0)
  return <><div className="page-head"><div><h1>{t('page.salespeople')}</h1><p>{t('people.intro')}</p></div>{canEdit && <SalespersonButton users={users} />}</div>
    <section className="list"><Filters action="/admin/salespeople"><div className="field"><label htmlFor="from">{t('coupons.from')}</label><input id="from" name="from" type="date" defaultValue={from} /></div><div className="field"><label htmlFor="to">{t('coupons.to')}</label><input id="to" name="to" type="date" defaultValue={to} /></div><button className="btn">{t('people.show')}</button></Filters>
      {rows.length ? <><div className="table-wrap"><table><thead><tr><th>{t('people.one')}</th><th className="num">{t('people.customers')}</th><th className="num">{t('people.sales')}</th><th className="num">{t('people.sold')}</th><th className="num">{t('people.back')}</th><th className="num">{t('people.net')}</th><th className="num">{t('people.commission.now')}</th><th className="num">{t('people.earned')}</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}><td><Link href={`/admin/salespeople/${r.id}?from=${from}&to=${to}`}><bdi>{r.name}</bdi></Link>{!r.active && <> <span className="pill">{t('locations.offState')}</span></>}</td><td className="num">{r.customers}</td><td className="num">{r.sales}</td><td className="num">{money(r.sold)}</td><td className="num">{r.back ? money(-r.back) : '\u2013'}</td><td className="num"><strong>{money(r.sold - r.back)}</strong></td><td className="num ltr">{`${r.commissionBps / 100}%`}</td><td className="num">{money(r.commission)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={3}>{t('purchases.total')}</th><td className="num">{money(sum('sold'))}</td><td className="num">{sum('back') ? money(-sum('back')) : '\u2013'}</td><td className="num">{money(sum('sold') - sum('back'))}</td><td /><td className="num">{money(sum('commission'))}</td></tr></tfoot></table></div><p className="said muted">{t('people.how')}</p></> : <p className="card">{t('people.empty')}</p>}</section></>
}
