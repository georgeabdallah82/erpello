import Link from 'next/link'
import { Denied } from '@/components/denied'
import { companyToday, day } from '@/lib/batches'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { owedList } from '@/lib/payables-server'
import { hasPermission } from '@/lib/permissions'
import { PayButton } from '../bills/actions'

const AGES = ['notDue', 'd30', 'd60', 'd90', 'older'] as const
export async function generateMetadata() { return { title: (await getI18n()).t('page.owed') } }
export default async function PayablesPage() {
  const user = await pageUser('payables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), today = await companyToday(), rows = await owedList(today), canEdit = hasPermission(user, 'payables.manage')
  const sum = (key: typeof AGES[number] | 'owed' | 'ahead') => rows.reduce((n, r) => n + r[key], 0), money = (n: number) => n ? formatMoney(n, locale) : '–', overdue = sum('owed') - sum('notDue')
  return <><div className="page-head"><div><h1>{t('page.owed')}</h1><p>{t('owed.intro')}</p></div></div>
    <dl className="stats"><div className="card"><dt>{t('owed.total')}</dt><dd><strong>{formatMoney(sum('owed'), locale)}</strong></dd></div><div className="card"><dt>{t('owed.overdue')}</dt><dd><strong className={overdue ? 'bad' : undefined}>{formatMoney(overdue, locale)}</strong></dd></div><div className="card"><dt>{t('owed.ahead')}</dt><dd><strong>{formatMoney(sum('ahead'), locale)}</strong></dd></div></dl>
    {rows.length ? <div className="table-wrap aging"><table><thead><tr><th>{t('products.vendor')}</th><th className="num">{t('owed.total')}</th>{AGES.map(a => <th key={a} className="num">{t(`owed.${a}`)}</th>)}<th className="num">{t('owed.ahead')}</th><th>{t('owed.next')}</th>{canEdit && <th aria-label={t('bills.pay')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><Link href={`/admin/payables/${r.id}`}><bdi>{r.name}</bdi></Link></td><td className="num"><strong>{money(r.owed)}</strong></td>{AGES.map(a => <td key={a} className="num">{a !== 'notDue' && r[a] ? <span className="problem">{money(r[a])}</span> : money(r[a])}</td>)}<td className="num">{money(r.ahead)}</td><td>{r.nextDue && <span className={day(r.nextDue) < today ? 'problem' : undefined}>{formatDay(r.nextDue, locale)}</span>}</td>{canEdit && <td className="actions">{r.owed > 0 && <PayButton supplier={{ id: r.id, name: r.name }} owed={r.owed} today={today} label={`${t('bills.pay.short')}: ${r.name}`} />}</td>}</tr>)}</tbody></table></div> : <p className="card">{t('owed.none')}</p>}
  </>
}
