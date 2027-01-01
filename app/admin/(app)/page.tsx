import Link from 'next/link'
import { SalesChart } from '@/components/sales-chart'
import { Icon } from '@/components/shell'
import { activity } from '@/lib/activity'
import { getCompanyProfile } from '@/lib/company/profile'
import { homeFigures } from '@/lib/home'
import { homeSales } from '@/lib/home-sales'
import { formatDateTime, hasMessage, type MessageKey } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { qty, sumText, type Sums } from '@/lib/measures'
import { itemsOf, visibleMenu } from '@/lib/menu'
import { isBought, under } from '@/lib/features'
import { formatMoney } from '@/lib/money'
import { pageStaff } from '@/lib/page'
import { ITS_PEOPLE, hasPermission, type Permission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { sees } from '@/lib/auth'

export default async function Home() {
  const user = await pageStaff(), { t, locale } = await getI18n(), can = (p: Permission) => hasPermission(user, p), setUp = can('settings.manage')
  const [{ value, levels, expiring, owed, orders, owing, sold, toDeliver, low, flow }, profile, people, recent, sales, products] = await Promise.all([homeFigures(user), getCompanyProfile(), setUp ? db.user.count({ where: ITS_PEOPLE }) : 0, can('activity.view') ? activity({ page: 1, size: 7 }) : null, homeSales(user), setUp && can('products.manage') ? db.product.count() : null])
  const money = (n: number) => formatMoney(n, locale, profile.currency)
  // Expired stock in pieces, kilos and so on, and nothing at zero.
  const expired = (bucket: string) => { const b: Sums | undefined = expiring?.find(x => x.bucket === bucket); return b ? { n: b.pieces + b.KG + b.L + b.M, text: sumText(t, b) } : { n: 0 } }
  const tile = (href: string, icon: string, label: MessageKey, figure: string, note: string, late = false) => <Link className="tile" href={href}><span className="tile-icon" data-late={late ? '' : undefined}><Icon name={icon} size={20} /></span><span>{t(label)}</span><div><strong>{figure}</strong><small className={late ? 'bad' : undefined}>{note}</small></div></Link>
  // What waits for someone. Nothing is listed at zero.
  const waiting = ([
    { n: levels?.out ?? 0, label: 'home.wait.out', href: '/admin/stock?state=out', bad: true }, { n: levels?.low ?? 0, label: 'home.wait.low', href: '/admin/stock?state=low' },
    { ...expired('expired'), label: 'home.wait.expired', href: '/admin/batches?view=expired', bad: true }, { ...expired('d30'), label: 'home.wait.soon', href: '/admin/batches' },
    { n: toDeliver?.late ?? 0, label: 'home.wait.toDeliver', href: '/admin/orders?view=late', bad: true }, { n: owing?.lateCustomers ?? 0, label: 'home.wait.owing', href: '/admin/invoices?view=overdue', bad: true },
    { n: owed?.lateSuppliers ?? 0, label: 'home.wait.bills', href: '/admin/bills?view=overdue', bad: true }, { n: orders?.late ?? 0, label: 'home.wait.orders', href: '/admin/purchase-orders', bad: true },
    { n: value?.noCost ?? 0, label: 'home.wait.noCost', href: '/admin/stock-value?nocost=1' },
  ] as { n: number; text?: string; label: MessageKey; href: string; bad?: true }[]).filter(w => w.n > 0 && !under(w.href.split('?')[0], user.closed))
  const steps = (setUp ? ([{ done: Boolean(profile.address && profile.phone), href: '/admin/settings', name: 'home.setup.company', body: 'home.setup.company.body' }, ...(products === null ? [] : [{ done: products > 0, href: '/admin/products', name: 'home.setup.products', body: 'home.setup.products.body' }] as const), { done: people > 1, href: '/admin/users', name: 'home.setup.team', body: 'home.setup.team.body' }] as const) : []).filter(s => !s.done)
  const change = sales?.before ? Math.round((sales.total / sales.before - 1) * 100) : null, series = sales ? (['till', 'invoices'] as const).filter(x => sales[x]) : [], seesProducts = can('products.view')
  // The apps, each with what is going on in it.
  const note = (key: MessageKey, n: number | undefined, bad = false) => (n ? { text: t(key, { n: n.toLocaleString('en-US') }), bad } : null)
  const notes: Record<string, { text: string; bad: boolean } | null | undefined> = {
    pos: note('app.note.till', sold?.open), orders: note('app.note.late', toDeliver?.late, true) ?? note('app.note.deliver', toDeliver?.open), invoices: note('app.note.overdue', owing?.lateCustomers, true),
    stock: note('app.note.out', levels?.out, true), buying: note('app.note.late', orders?.late, true) ?? note('app.note.ordered', orders?.open), bills: note('app.note.overdue', owed?.lateSuppliers, true),
  }
  const path = flow.filter(f => f.step !== 'QUOTE' || sees(user, 'quotes')), FLOW = { QUOTE: ['home.flow.quotes', '/admin/quotes?view=open'], ORDER: ['orders.view.open', '/admin/orders?view=open'], open: ['invoices.view.open', '/admin/invoices?view=open'], overdue: ['bills.view.overdue', '/admin/invoices?view=overdue'] } as const, figures = value || levels || owed || orders || owing || sold || toDeliver
  const apps = visibleMenu(can, user.access.operator, user.closed).filter(a => a.id !== 'home')
  return <>
    <div className="page-head"><div><h1>{t('home.hello', { name: user.name })}</h1><p>{new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: profile.timeZone }).format(new Date())}</p></div></div>
    {apps.length > 0 && <nav className={figures ? 'apps apps-small' : 'apps'} aria-label={t('nav.areas')}>{apps.map(a => { const first = itemsOf(a)[0], n = notes[a.id]; return <Link key={a.id} href={first.href} data-app={a.id}><span aria-hidden="true"><Icon name={a.icon} size={38} /></span>{t(a.label)}{!isBought(first, user.access.company) ? <small>{t('operator.notBought')}</small> : n && <small className={n.bad ? 'bad' : undefined}>{n.text}</small>}</Link> })}</nav>}
    {(value || levels || owed || orders || owing || sold || toDeliver) && <div className="tiles">
      {sold && tile('/admin/till/sales', 'tillSales', 'home.sold', money(sold.total), t('home.sold.note', { n: sold.count.toLocaleString('en-US'), open: sold.open }))}
      {owing && tile('/admin/receivables', 'receivables', 'home.owing', money(owing.total), owing.late ? t('home.owed.late', { amount: money(owing.late) }) : t('home.owed.none'), owing.late > 0)}
      {owed && tile('/admin/payables', 'owed', 'home.owed', money(owed.total), owed.late ? t('home.owed.late', { amount: money(owed.late) }) : t('home.owed.none'), owed.late > 0)}
      {toDeliver && tile('/admin/orders', 'orders', 'home.toDeliver', toDeliver.open.toLocaleString('en-US'), toDeliver.late ? t('home.toDeliver.late', { n: toDeliver.late }) : t('home.toDeliver.fine'), toDeliver.late > 0)}
      {value && tile('/admin/stock-value', 'stockValue', 'home.value', money(value.value), t('home.value.note', { amount: sumText(t, value, true) }))}
      {levels && !toDeliver && tile('/admin/stock', 'levels', 'home.items', (levels.ok + levels.low + levels.out).toLocaleString('en-US'), t('home.items.note', { n: levels.ok.toLocaleString('en-US') }))}
      {orders && tile('/admin/purchase-orders', 'purchases', 'home.orders', orders.open.toLocaleString('en-US'), t('home.orders.note'))}
    </div>}
    {path.length > 1 && <section className="card"><div className="row spread"><h2>{t('home.flow')}</h2><span className="muted">{t('home.flow.now')}</span></div><div className="flow">{path.map(f => <Link key={f.step} href={FLOW[f.step][1]} data-late={f.step === 'overdue' && f.count ? '' : undefined}><span>{t(FLOW[f.step][0])}</span><strong>{f.count.toLocaleString('en-US')}</strong><span>{money(f.sum)}</span></Link>)}</div></section>}
    {steps.length > 0 && <section className="card"><h2>{t('home.setup')}</h2><ul className="todo">{steps.map(s => <li key={s.href}><div><h3>{t(s.name)}</h3><p className="muted">{t(s.body)}</p></div><Link className="btn btn-small" href={s.href} aria-label={`${t('home.setup.do')}: ${t(s.name)}`}>{t('home.setup.do')}</Link></li>)}</ul></section>}
    <div className="home">
      <div>
      {sales && <SalesChart days={sales.days} series={series} currency={profile.currency} total={money(sales.total)} note={change === null ? t('home.sales.days') : `${t(change > 0 ? 'home.sales.up' : change < 0 ? 'home.sales.down' : 'home.sales.same', { percent: Math.abs(change) })} \u00b7 ${t('home.sales.days')}`} />}
      {recent && <section className="card later"><div className="row spread"><h2>{t('home.recent')}</h2>{recent.rows.length > 0 && <Link href="/admin/activity">{t('home.recent.all')}</Link>}</div>{recent.rows.length ? <ul className="lines">{recent.rows.map(r => { const key = `action.${r.action}`; return <li key={r.id}><div><div>{hasMessage(key) ? t(key) : r.action}</div><small className="muted"><bdi>{r.actor?.name ?? t('common.system')}</bdi></small></div><small className="muted">{formatDateTime(r.createdAt, locale, profile.timeZone)}</small></li> })}</ul> : <p className="muted">{t('activity.empty')}</p>}</section>}
      </div><div>
      {(value || levels || owed || orders || owing || sold || toDeliver) && <section className="card"><h2>{t('home.wait')}</h2>{waiting.length ? <ul className="lines">{waiting.map(w => <li key={w.href}><Link href={w.href}><span className={w.bad ? 'count count-bad' : 'count'}>{w.text ?? w.n.toLocaleString('en-US')}</span><span>{t(w.label)}</span></Link></li>)}</ul> : <p className="muted">{t('home.wait.none')}</p>}</section>}
      {low && low.length > 0 && <section className="card"><div className="row spread"><h2>{t('home.low')}</h2><Link href="/admin/stock?state=low">{t('home.low.all')}</Link></div><ul className="lines">{low.map(l => <li key={`${l.productId}:${l.variantId}`}><span><bdi>{l.name}</bdi>{l.size && <> <span className="muted"><bdi>{l.size}</bdi></span></>}</span><strong>{t('home.low.left', { amount: qty(t, l.onHand - l.reserved, l.measure) })}</strong></li>)}</ul></section>}
      {sales && <section className="card"><div><h2>{t('home.best')}</h2><p className="muted">{t('home.best.days')}</p></div>{sales.best.length ? <ul className="best">{sales.best.map(b => <li key={b.id}><span>{seesProducts ? <Link href={`/admin/products/${b.id}`}><bdi>{b.name}</bdi></Link> : <bdi>{b.name}</bdi>}<strong>{money(b.total)}</strong></span><div className="meter"><i style={{ inlineSize: `${b.total / sales.best[0].total * 100}%` }} /></div></li>)}</ul> : <p className="muted">{t('home.best.empty')}</p>}</section>}
      </div>
    </div>
  </>
}
