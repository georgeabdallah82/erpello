'use client'
import { Activity, ArrowLeftRight, ChevronRight, Plus, Barcode, BookOpen, Boxes, Building2, CreditCard, CalendarClock, ChevronDown, ClipboardCheck, FileSpreadsheet, FolderTree, Handshake, HeartPulse, House, ListPlus, Lock, LogOut, MapPin, Menu, Package, Repeat, ScrollText, Search, Settings, ShoppingCart, Tags, TrendingDown, UserRound, Users, Wallet, X, Coins, HandCoins, ReceiptText, BadgePercent, Calculator, Clock, Receipt, SlidersHorizontal, TicketPercent, Gift, ContactRound, Store, Banknote, FileText, FileQuestion, ClipboardList, Truck, Undo2, IdCard, Percent, Star, UserCheck, Hash, FilePlus2, Printer, ChartColumn, ChartNoAxesCombined, Landmark, CirclePlus, MessageSquareText, Route, Ruler, LayoutDashboard } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { LanguageSwitch } from '@/components/language-switch'
import { send } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { forgetTill } from '@/lib/till-device'
import { CREATE, itemsOf, locate, visibleMenu, type MenuArea } from '@/lib/menu'
import { FeaturesOff } from '@/components/features'
import { closedFeatures, isBought, under, type Bought } from '@/lib/features'
import type { Permission } from '@/lib/permissions'

const ICONS: Record<string, typeof House> = { home: House, user: UserRound, settings: Settings, company: Building2, cards: CreditCard, users: Users, activity: Activity, health: HeartPulse, stock: Package, categories: FolderTree, optionLists: Ruler, prices: Tags, import: FileSpreadsheet, fields: ListPlus, levels: Boxes, money: Wallet, books: BookOpen, entries: ScrollText, transfers: ArrowLeftRight, takes: ClipboardCheck, locations: MapPin, batches: CalendarClock, serials: Hash, debits: FilePlus2, papers: Printer, taxes: Landmark, fees: CirclePlus, reasons: MessageSquareText, deliveryTypes: Route, tillScreen: LayoutDashboard, reports: ChartColumn, reportSales: ChartNoAxesCombined, labels: Barcode, reorder: TrendingDown, purchases: ShoppingCart, suppliers: Handshake, stockValue: Coins, bills: ReceiptText, invoices: FileText, receivables: Banknote, owed: HandCoins, sell: Store, customers: ContactRound, priceLists: BadgePercent, till: Calculator, tillSales: Receipt, tillShifts: Clock, tillSetup: SlidersHorizontal, coupons: TicketPercent, giftCards: Gift, quotes: FileQuestion, orders: ClipboardList, deliveries: Truck, returns: Undo2, drivers: IdCard, promotions: Percent, points: Star, salespeople: UserCheck }
const OPEN = 'erpello-open-company'
export const Icon = ({ name, size = 18 }: { name: string; size?: number }) => { const I = ICONS[name] ?? House; return <I size={size} strokeWidth={size > 24 ? 1.6 : 2} aria-hidden="true" /> }

// The areas, with the pages of the open one under it. `link` makes what is pressed: a client's links, the super admin's
// buttons.
export function SideMenu({ areas, open, before, link }: { areas: MenuArea[]; open: string; before?: React.ReactNode; link: (o: { href: string; className?: string; on: boolean; area?: string; key: string; item?: MenuArea['groups'][number]['items'][number]; children: React.ReactNode }) => React.ReactNode }) {
  const { t } = useI18n()
  return <nav aria-label={t('nav.areas')}>{before}{areas.map(a => { const items = itemsOf(a), on = a.id === open, alone = a.id === 'home'; return <div key={a.id}>
    {link({ key: a.id, href: items[0].href, area: a.id, on, className: alone ? 'area alone' : 'area', children: <><Icon name={a.icon} />{t(a.label)}{!alone && (on ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} className="turn" aria-hidden="true" />)}</> })}
    {on && !alone && <div className="sub" role="group" aria-label={t('nav.sections')}>{a.groups.map((g, i) => <Fragment key={g.label ?? i}>{g.label && a.groups.length > 1 && <strong>{t(g.label)}</strong>}{g.items.map(item => link({ key: item.href, href: item.href, on: false, item, children: t(item.label) }))}</Fragment>)}</div>}
  </div> })}</nav>
}

// The areas are always at the side, an icon and a word each; on top, the pages of the open one, a search, something new and the
// account. On a phone the areas are a drawer. The till has the whole screen (`alone`), with a bar of its own.
export function Shell({ operator, bought, company, companies, user, permissions, children }: { operator: boolean; bought: Bought; company: { id: string; name: string }; companies: { id: string; name: string }[]; user: { name: string; email: string; role: string }; permissions: Permission[]; children: React.ReactNode }) {
  const { t, locale } = useI18n(), pathname = usePathname(), router = useRouter()
  const closed = useMemo(() => (operator ? [] : closedFeatures(bought)), [operator, bought]), menu = useMemo(() => visibleMenu(p => permissions.includes(p), operator, closed), [permissions, operator, closed])
  const here = locate(menu, pathname), area = here?.area ?? menu[0], alone = pathname === '/admin/till'
  const [open, setOpen] = useState(false), [account, setAccount] = useState(false), [making, setMaking] = useState(false), [mark, setMark] = useState(0), [searching, setSearching] = useState(false), [query, setQuery] = useState(''), [moved, setMoved] = useState(false)
  const pop = useRef<HTMLDivElement>(null), make = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  // The drawer stays open when an area is chosen, to show its pages, and closes on a page. In the same step as the page
  // changes: any later would shut a search that was just opened on the new page.
  useLayoutEffect(() => { setAccount(false); setMaking(false); setSearching(false); setQuery('') }, [pathname])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true) } if (e.key === 'Escape') { setAccount(false); setMaking(false); setOpen(false) } }
    const click = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node)) setAccount(false); if (!make.current?.contains(e.target as Node)) setMaking(false) }
    document.addEventListener('keydown', key); document.addEventListener('mousedown', click)
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', click) }
  }, [])
  // Another tab of this browser opened another company: this one no longer shows what the next click would open.
  useEffect(() => {
    const other = (e: StorageEvent) => { if (e.key === OPEN && e.newValue && e.newValue !== company.id) setMoved(true) }
    try { localStorage.setItem(OPEN, company.id) } catch {}
    window.addEventListener('storage', other)
    return () => window.removeEventListener('storage', other)
  }, [company.id])
  const leave = async () => { await forgetTill(); await send('/api/operator/leave', 'POST', {}, ''); window.location.assign('/operator') }
  const news = CREATE.filter(c => permissions.includes(c.permission as Permission) && !under(c.href, closed) && isBought(c, bought))
  const found = [...menu.flatMap(a => itemsOf(a).map(i => ({ ...i, area: t(a.label), name: t(i.label) }))), ...news.filter(c => c.href !== '/admin/till').map(c => ({ ...c, area: t('nav.new'), name: t(c.label) }))].filter(i => `${i.name} ${i.area}`.toLowerCase().includes(query.trim().toLowerCase()))

  return <>
    <a className="skip" href="#page">{t('common.skip')}</a>
    <div className={alone ? 'app wide alone' : 'app wide'} data-company={company.id} data-home={area.id === 'home' ? '' : undefined}>
      {!alone && <aside id="side" className={open ? 'side open' : 'side'}>
        <div className="side-head"><strong title={company.name}><bdi>{company.name}</bdi></strong></div>
        <SideMenu areas={menu} open={area.id} link={({ key, href, className, on, item, children }) => <Link key={key} href={href} className={className} aria-current={item ? (here?.item.href === href ? 'page' : undefined) : on ? 'true' : undefined} onClick={item || key === 'home' ? () => setOpen(false) : undefined}>{children}{item && !isBought(item, bought) && <Lock size={14} className="locked" role="img" aria-label={t('operator.notBought')} />}</Link>} />
      </aside>}
      {!alone && <nav className="rail" aria-label={t('nav.areas')}><Link href="/admin" className="rail-mark" aria-label={t('app.name')}><img src="/brand/erpello-mark-color.svg" alt="" /></Link>
        {menu.map(a => { const first = itemsOf(a)[0]; return <Link key={a.id} href={first.href} data-app={a.id} aria-current={a.id === area.id ? 'true' : undefined}><Icon name={a.icon} size={20} /><span>{t(a.label)}</span>{!isBought(first, bought) && <Lock size={12} className="rail-lock" role="img" aria-label={t('operator.notBought')} />}</Link> })}</nav>}
      <div className="work">
        {!alone && <header className="bar">
          <button type="button" className="bar-btn menu-btn" aria-expanded={open} aria-controls="side" onClick={() => setOpen(o => !o)}>{open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}{t('nav.menu')}</button>
          {area.id === 'home' ? <strong className="bar-app"><bdi>{company.name}</bdi></strong> : <><Link href={itemsOf(area)[0].href} className="bar-app">{t(area.label)}</Link>
            <nav className="bar-pages" aria-label={t('nav.sections')}>{itemsOf(area).map(i => <Link key={i.href} href={i.href} aria-current={here?.item.href === i.href ? 'page' : undefined}>{t(i.label)}{!isBought(i, bought) && <Lock size={13} role="img" aria-label={t('operator.notBought')} />}</Link>)}</nav></>}
          <button type="button" className="bar-btn find-btn" aria-label={t('nav.search')} onClick={() => { setOpen(false); setMark(0); setSearching(true) }}><Search size={17} aria-hidden="true" /><span>{t('nav.search')}</span><kbd className="ltr">{'Ctrl K'}</kbd></button>
          {news.length > 0 && <div className="menu-pop" ref={make}><button type="button" className={area.id === 'home' ? 'btn new-btn btn-main' : 'btn new-btn'} aria-expanded={making} onClick={() => setMaking(m => !m)}><Plus size={17} aria-hidden="true" />{t('nav.new')}</button>{making && <div>{news.map(c => <Link key={c.href} href={c.href} onClick={() => setMaking(false)}><Icon name={c.icon} />{t(c.label)}</Link>)}</div>}</div>}
          <div className="menu-pop" ref={pop}>
            <button type="button" className="bar-btn" aria-expanded={account} aria-label={`${t('nav.account')}: ${company.name}`} onClick={() => setAccount(a => !a)}><span className="initial" aria-hidden="true">{[...user.name.trim()][0]?.toUpperCase()}</span><span className="bar-who"><bdi>{user.name}</bdi><small><bdi>{company.name}</bdi></small></span><ChevronDown size={16} aria-hidden="true" /></button>
            {account && <div>
              <div className="who"><strong>{user.name}</strong><span className="muted ltr">{user.email}</span><span className="muted">{user.role}</span></div>
              {!operator && <Link href="/admin/profile"><UserRound size={18} aria-hidden="true" />{t('page.profile')}</Link>}
              {companies.filter(c => c.id !== company.id).map(c => <button type="button" key={c.id} aria-label={`${t('nav.switch')}: ${c.name}`} onClick={async () => { if ((await send('/api/admin/companies', 'POST', { id: c.id }, '')).ok) window.location.assign('/admin') }}><Repeat size={18} aria-hidden="true" />{c.name}</button>)}
              <LanguageSwitch className="" />
              {operator ? <button type="button" onClick={leave}><LogOut size={18} aria-hidden="true" />{t('operator.leave')}</button> : <button type="button" onClick={async () => { await forgetTill(); await send('/api/admin/logout', 'POST', {}, ''); window.location.assign('/admin/login') }}><LogOut size={18} aria-hidden="true" />{t('nav.signOut')}</button>}
            </div>}
          </div>
        </header>}
        {operator && <div className="visit"><span>{t('operator.visit', { name: company.name })}{here && !isBought(here.item, bought) && <> <strong>{t('operator.notBought.body')}</strong></>}</span><button type="button" className="btn btn-small" onClick={leave}>{t('operator.leave')}</button></div>}
        <main id="page" className={alone ? 'page-alone' : 'page'} key={locale} onClick={() => setOpen(false)}><FeaturesOff.Provider value={closed}>{children}</FeaturesOff.Provider></main>
      </div>
    </div>
    {moved && <Dialog title={t('nav.moved')} onClose={() => window.location.assign('/admin')}><p>{t('nav.moved.body', { name: company.name })}</p><div className="row"><button type="button" className="btn btn-main" onClick={() => window.location.assign('/admin')}>{t('common.continue')}</button></div></Dialog>}
    {searching && <Dialog title={t('nav.search')} onClose={() => setSearching(false)}>
      <form className="stack" onSubmit={e => { e.preventDefault(); const to = found[mark] ?? found[0]; if (to) { setSearching(false); router.push(to.href) } }}>
        <div className="field"><input aria-label={t('nav.search')} value={query} onChange={e => { setQuery(e.target.value); setMark(0) }} onKeyDown={e => { const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (step && found.length) { e.preventDefault(); const next = (mark + step + found.length) % found.length; setMark(next); list.current?.children[next]?.scrollIntoView({ block: 'nearest' }) } }} /></div>
        <div className="palette" ref={list}>{found.map((i, n) => <Link key={i.href} href={i.href} data-on={n === mark ? '' : undefined} onClick={() => setSearching(false)}><Icon name={i.icon} />{i.name} <span className="muted">{i.area}</span></Link>)}{!found.length && <p className="muted">{t('nav.search.empty')}</p>}</div>
        <button type="button" className="btn" onClick={() => setSearching(false)}>{t('common.close')}</button>
      </form>
    </Dialog>}
  </>
}
