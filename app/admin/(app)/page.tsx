import Link from 'next/link'
import { activity } from '@/lib/activity'
import { getCompanyProfile } from '@/lib/company/profile'
import { homeFigures } from '@/lib/home'
import { formatDateTime, hasMessage, type MessageKey } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { sumText, type Sums } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageStaff } from '@/lib/page'
import { ITS_PEOPLE, hasPermission, type Permission } from '@/lib/permissions'
import { db } from '@/lib/prisma'

export default async function Home() {
  const user = await pageStaff(), { t, locale } = await getI18n(), can = (p: Permission) => hasPermission(user, p), setUp = can('settings.manage')
  const [{ value, levels, expiring, owed, orders, owing, sold }, profile, people, recent] = await Promise.all([homeFigures(user), getCompanyProfile(), setUp ? db.user.count({ where: ITS_PEOPLE }) : 0, can('activity.view') ? activity({ page: 1, size: 7 }) : null])
  const money = (n: number) => formatMoney(n, locale, profile.currency)
  // Expired stock in pieces, kilos and so on, and nothing at zero.
  const expired = (bucket: string) => { const b: Sums | undefined = expiring?.find(x => x.bucket === bucket); return b ? { n: b.pieces + b.KG + b.L + b.M, text: sumText(t, b) } : { n: 0 } }
  const tile = (href: string, look: string, label: MessageKey, figure: string, note: string) => <Link className={`tile ${look}`} href={href}><span>{t(label)}</span><div><strong>{figure}</strong>{note}</div></Link>
  // What waits for someone. Nothing is listed at zero.
  const waiting = ([
    { n: levels?.out ?? 0, label: 'home.wait.out', href: '/admin/stock?state=out', bad: true }, { n: levels?.low ?? 0, label: 'home.wait.low', href: '/admin/stock?state=low' },
    { ...expired('expired'), label: 'home.wait.expired', href: '/admin/batches?view=expired', bad: true }, { ...expired('d30'), label: 'home.wait.soon', href: '/admin/batches' },
    { n: owing?.lateCustomers ?? 0, label: 'home.wait.owing', href: '/admin/invoices?view=overdue', bad: true },
    { n: owed?.lateSuppliers ?? 0, label: 'home.wait.bills', href: '/admin/bills?view=overdue', bad: true }, { n: orders?.late ?? 0, label: 'home.wait.orders', href: '/admin/purchase-orders', bad: true },
    { n: value?.noCost ?? 0, label: 'home.wait.noCost', href: '/admin/stock-value?nocost=1' },
  ] as { n: number; text?: string; label: MessageKey; href: string; bad?: true }[]).filter(w => w.n > 0)
  const steps = setUp ? ([{ done: Boolean(profile.address && profile.phone), href: '/admin/settings', name: 'home.setup.company', body: 'home.setup.company.body' }, { done: people > 1, href: '/admin/users', name: 'home.setup.team', body: 'home.setup.team.body' }] as const) : []
  const actions = ([['pos.sell', '/admin/till', 'page.till'], ['receivables.manage', '/admin/invoices/new', 'invoices.add'], ['products.manage', '/admin/products/new', 'products.add'], ['purchaseOrders.manage', '/admin/purchase-orders/new', 'purchases.add'], ['payables.manage', '/admin/bills/new', 'bills.add'], ['inventory.manage', '/admin/stock-takes', 'takes.start']] as const).filter(([p]) => can(p))
  return <>
    <div className="page-head"><h1>{t('home.hello', { name: user.name })}</h1>{actions.length > 0 && <div className="row">{actions.map(([, href, label], i) => <Link key={href} className={i ? 'btn' : 'btn btn-main'} href={href}>{t(label)}</Link>)}</div>}</div>
    {(value || levels || owed || orders || owing || sold) && <div className="tiles">
      {sold && tile('/admin/till/sales', value ? '' : 'tile-ice', 'home.sold', money(sold.total), t('home.sold.note', { n: sold.count.toLocaleString('en-US'), open: sold.open }))}
      {value && tile('/admin/stock-value', 'tile-ice', 'home.value', money(value.value), t('home.value.note', { amount: sumText(t, value, true) }))}
      {levels && tile('/admin/stock', '', 'home.items', (levels.ok + levels.low + levels.out).toLocaleString('en-US'), t('home.items.note', { n: levels.ok.toLocaleString('en-US') }))}
      {orders && tile('/admin/purchase-orders', '', 'home.orders', orders.open.toLocaleString('en-US'), t('home.orders.note'))}
      {owing && tile('/admin/receivables', '', 'home.owing', money(owing.total), owing.late ? t('home.owed.late', { amount: money(owing.late) }) : t('home.owed.none'))}
      {owed && tile('/admin/payables', 'tile-blue', 'home.owed', money(owed.total), owed.late ? t('home.owed.late', { amount: money(owed.late) }) : t('home.owed.none'))}
    </div>}
    {steps.some(s => !s.done) && <section className="card"><h2>{t('home.setup')}</h2><ul className="todo">{steps.map(s => <li key={s.href}><div><h3><Link href={s.href}>{t(s.name)}</Link></h3><p className="muted">{t(s.body)}</p></div><span className={s.done ? 'pill pill-ok' : 'pill pill-wait'}>{t(s.done ? 'home.done' : 'home.todo')}</span></li>)}</ul></section>}
    <div className="home">
      {(value || levels || owed || orders || owing || sold) && <section><h2>{t('home.wait')}</h2>{waiting.length ? <ul className="lines">{waiting.map(w => <li key={w.href}><Link href={w.href}><span className={w.bad ? 'count count-bad' : 'count'}>{w.text ?? w.n.toLocaleString('en-US')}</span><span>{t(w.label)}</span></Link></li>)}</ul> : <p className="card">{t('home.wait.none')}</p>}</section>}
      {recent && <section><h2>{t('home.recent')}</h2>{recent.rows.length ? <><ul className="lines">{recent.rows.map(r => { const key = `action.${r.action}`; return <li key={r.id}><div><div>{hasMessage(key) ? t(key) : r.action}</div><small className="muted"><bdi>{r.actor?.name ?? t('common.system')}</bdi></small></div><small className="muted">{formatDateTime(r.createdAt, locale, profile.timeZone)}</small></li> })}</ul><Link href="/admin/activity">{t('home.recent.all')}</Link></> : <p className="card">{t('activity.empty')}</p>}</section>}
    </div>
  </>
}
