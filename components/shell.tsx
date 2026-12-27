'use client'
import { Activity, ArrowLeftRight, Barcode, BookOpen, Boxes, Building2, CalendarClock, ChevronDown, ClipboardCheck, FileSpreadsheet, FolderTree, Handshake, HeartPulse, House, ListPlus, Lock, LogOut, MapPin, Menu, Package, Repeat, ScrollText, Search, Settings, ShoppingCart, Tags, TrendingDown, UserRound, Users, Wallet, X, Coins, HandCoins, ReceiptText, BadgePercent, Calculator, Clock, Receipt, SlidersHorizontal, ContactRound, Store, Banknote, FileText } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { LanguageSwitch } from '@/components/language-switch'
import { send } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { itemsOf, locate, visibleMenu } from '@/lib/menu'
import { isBought, type ModuleId } from '@/lib/modules'
import type { Permission } from '@/lib/permissions'

const ICONS: Record<string, typeof House> = { home: House, user: UserRound, settings: Settings, company: Building2, users: Users, activity: Activity, health: HeartPulse, stock: Package, categories: FolderTree, prices: Tags, import: FileSpreadsheet, fields: ListPlus, levels: Boxes, money: Wallet, books: BookOpen, entries: ScrollText, transfers: ArrowLeftRight, takes: ClipboardCheck, locations: MapPin, batches: CalendarClock, labels: Barcode, reorder: TrendingDown, purchases: ShoppingCart, suppliers: Handshake, stockValue: Coins, bills: ReceiptText, invoices: FileText, receivables: Banknote, owed: HandCoins, sell: Store, customers: ContactRound, priceLists: BadgePercent, till: Calculator, tillSales: Receipt, tillShifts: Clock, tillSetup: SlidersHorizontal }
const OPEN = 'erpello-open-company'
export const Icon = ({ name }: { name: string }) => { const I = ICONS[name] ?? House; return <I size={18} aria-hidden="true" /> }

// The areas on ink, this area's pages beside them, and a bar with the page search and the account menu. On a phone the
// areas and pages are a drawer.
export function Shell({ operator, modules, company, companies, user, permissions, children }: { operator: boolean; modules: ModuleId[]; company: { id: string; name: string }; companies: { id: string; name: string }[]; user: { name: string; email: string; role: string }; permissions: Permission[]; children: React.ReactNode }) {
  const { t, locale } = useI18n(), pathname = usePathname(), router = useRouter()
  const menu = useMemo(() => visibleMenu(p => permissions.includes(p), operator), [permissions, operator])
  const here = locate(menu, pathname), area = here?.area ?? menu[0]
  const [open, setOpen] = useState(false), [account, setAccount] = useState(false), [searching, setSearching] = useState(false), [query, setQuery] = useState(''), [moved, setMoved] = useState(false)
  const pop = useRef<HTMLDivElement>(null)
  // The drawer stays open when an area is chosen, to show its pages, and closes on a page.
  useEffect(() => { setAccount(false); setSearching(false); setQuery('') }, [pathname])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true) } if (e.key === 'Escape') { setAccount(false); setOpen(false) } }
    const click = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node)) setAccount(false) }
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
  const leave = async () => { await send('/api/operator/leave', 'POST', {}, ''); window.location.assign('/operator') }
  const found = menu.flatMap(a => itemsOf(a).map(i => ({ ...i, area: t(a.label), name: t(i.label) }))).filter(i => `${i.name} ${i.area}`.toLowerCase().includes(query.trim().toLowerCase()))

  return <>
    <a className="skip" href="#page">{t('common.skip')}</a>
    <div className="app" data-company={company.id}>
      <aside id="side" className={open ? 'side open' : 'side'}>
        <div className="rail"><Link href="/admin" aria-label={t('nav.home')}><img src="/brand/erpello-mark-reversed.svg" alt="" /></Link><nav aria-label={t('nav.areas')}>{menu.map(a => <Link key={a.id} href={itemsOf(a)[0].href} aria-current={a.id === area.id ? 'true' : undefined}><Icon name={a.icon} />{t(a.label)}</Link>)}</nav></div>
        <div className="pages"><strong><bdi>{company.name}</bdi></strong>
          <nav className="stack" aria-label={t('nav.sections')}>{area.groups.map((g, i) => <div className="group" key={g.label ?? i}>{g.label && <strong>{t(g.label)}</strong>}{g.items.map(item => <Link key={item.href} href={item.href} aria-current={here?.item.href === item.href ? 'page' : undefined} onClick={() => setOpen(false)}><Icon name={item.icon} />{t(item.label)}{!isBought(item.permission, modules) && <Lock size={14} className="locked" role="img" aria-label={t('operator.notBought')} />}</Link>)}</div>)}</nav></div>
      </aside>
      <div className="work">
        <header className="bar">
          <button type="button" className="bar-btn menu-btn" aria-expanded={open} aria-controls="side" onClick={() => setOpen(o => !o)}>{open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}{t('nav.menu')}</button>
          <Link href="/admin" className="bar-logo" aria-label={t('nav.home')}><img src="/brand/erpello-logo-reversed.svg" alt="" /></Link>
          <button type="button" className="bar-btn find-btn" aria-label={t('nav.search')} onClick={() => { setOpen(false); setSearching(true) }}><Search size={18} aria-hidden="true" /><span>{t('nav.search')}</span><kbd className="ltr">{'Ctrl K'}</kbd></button>
          <div className="menu-pop" ref={pop}>
            <button type="button" className="bar-btn" aria-expanded={account} aria-label={`${t('nav.account')}: ${company.name}`} onClick={() => setAccount(a => !a)}><span className="initial" aria-hidden="true">{[...user.name.trim()][0]?.toUpperCase()}</span><span><bdi>{user.name}</bdi></span><ChevronDown size={16} aria-hidden="true" /></button>
            {account && <div>
              <div className="who"><strong>{user.name}</strong><span className="muted ltr">{user.email}</span><span className="muted">{user.role}</span></div>
              {!operator && <Link href="/admin/profile"><UserRound size={18} aria-hidden="true" />{t('page.profile')}</Link>}
              {companies.filter(c => c.id !== company.id).map(c => <button type="button" key={c.id} aria-label={`${t('nav.switch')}: ${c.name}`} onClick={async () => { if ((await send('/api/admin/companies', 'POST', { id: c.id }, '')).ok) window.location.assign('/admin') }}><Repeat size={18} aria-hidden="true" />{c.name}</button>)}
              <LanguageSwitch className="" />
              {operator ? <button type="button" onClick={leave}><LogOut size={18} aria-hidden="true" />{t('operator.leave')}</button> : <button type="button" onClick={async () => { await send('/api/admin/logout', 'POST', {}, ''); window.location.assign('/admin/login') }}><LogOut size={18} aria-hidden="true" />{t('nav.signOut')}</button>}
            </div>}
          </div>
        </header>
        {operator && <div className="visit"><span>{t('operator.visit', { name: company.name })}{here && !isBought(here.item.permission, modules) && <> <strong>{t('operator.notBought.body')}</strong></>}</span><button type="button" className="btn btn-small" onClick={leave}>{t('operator.leave')}</button></div>}
        <main id="page" className="page" key={locale} onClick={() => setOpen(false)}>{children}</main>
      </div>
    </div>
    {moved && <Dialog title={t('nav.moved')} onClose={() => window.location.assign('/admin')}><p>{t('nav.moved.body', { name: company.name })}</p><div className="row"><button type="button" className="btn btn-main" onClick={() => window.location.assign('/admin')}>{t('common.continue')}</button></div></Dialog>}
    {searching && <Dialog title={t('nav.search')} onClose={() => setSearching(false)}>
      <form className="stack" onSubmit={e => { e.preventDefault(); if (found[0]) { setSearching(false); router.push(found[0].href) } }}>
        <div className="field"><input aria-label={t('nav.search')} value={query} onChange={e => setQuery(e.target.value)} /></div>
        <div className="side-list stack">{found.map(i => <Link key={i.href} href={i.href} onClick={() => setSearching(false)}>{i.name} <span className="muted">{i.area}</span></Link>)}{!found.length && <p className="muted">{t('nav.search.empty')}</p>}</div>
        <button type="button" className="btn" onClick={() => setSearching(false)}>{t('common.close')}</button>
      </form>
    </Dialog>}
  </>
}
