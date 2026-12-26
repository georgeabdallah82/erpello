'use client'
import { Activity, ArrowLeftRight, Barcode, BookOpen, Boxes, Building2, CalendarClock, ClipboardCheck, FileSpreadsheet, FolderTree, Handshake, HeartPulse, House, ListPlus, LogOut, MapPin, Menu, Package, Repeat, ScrollText, Search, Settings, ShoppingCart, Tags, TrendingDown, UserRound, Users, Wallet, X, Coins, HandCoins, ReceiptText } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { LanguageSwitch } from '@/components/language-switch'
import { send } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { itemsOf, locate, visibleMenu } from '@/lib/menu'
import type { Permission } from '@/lib/permissions'

const ICONS: Record<string, typeof House> = { home: House, user: UserRound, settings: Settings, company: Building2, users: Users, activity: Activity, health: HeartPulse, stock: Package, categories: FolderTree, prices: Tags, import: FileSpreadsheet, fields: ListPlus, levels: Boxes, money: Wallet, books: BookOpen, entries: ScrollText, transfers: ArrowLeftRight, takes: ClipboardCheck, locations: MapPin, batches: CalendarClock, labels: Barcode, reorder: TrendingDown, purchases: ShoppingCart, suppliers: Handshake, stockValue: Coins, bills: ReceiptText, owed: HandCoins }
const OPEN = 'erpello-open-company'
const Icon = ({ name }: { name: string }) => { const I = ICONS[name] ?? House; return <I size={18} aria-hidden="true" /> }

// The top bar (areas), the sidebar (this area's pages), the account menu and the page search. On a phone the sidebar
// is a drawer that also lists the areas.
export function Shell({ operator, company, companies, user, permissions, children }: { operator: boolean; company: { id: string; name: string }; companies: { id: string; name: string }[]; user: { name: string; email: string; role: string }; permissions: Permission[]; children: React.ReactNode }) {
  const { t, locale } = useI18n(), pathname = usePathname(), router = useRouter()
  const menu = useMemo(() => visibleMenu(p => permissions.includes(p), operator), [permissions, operator])
  const here = locate(menu, pathname), area = here?.area ?? menu[0]
  const [open, setOpen] = useState(false), [account, setAccount] = useState(false), [searching, setSearching] = useState(false), [query, setQuery] = useState(''), [moved, setMoved] = useState(false)
  const pop = useRef<HTMLDivElement>(null)
  useEffect(() => { setOpen(false); setAccount(false); setSearching(false); setQuery('') }, [pathname])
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
  const areaLinks = menu.map(a => <Link key={a.id} href={itemsOf(a)[0].href} aria-current={a.id === area.id ? 'true' : undefined}><Icon name={a.icon} />{t(a.label)}</Link>)

  return <>
    <a className="skip" href="#page">{t('common.skip')}</a>
    <header className="topbar">
      <button type="button" className="top-btn menu-btn" aria-expanded={open} aria-controls="side" onClick={() => setOpen(o => !o)}>{open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}{t('nav.menu')}</button>
      <Link href="/admin" aria-label={t('nav.home')}><img src="/brand/erpello-logo-reversed.svg" alt="" /></Link>
      <nav className="areas" aria-label={t('nav.areas')}>{areaLinks}</nav>
      <button type="button" className="top-btn" aria-label={t('nav.search')} onClick={() => setSearching(true)}><Search size={18} aria-hidden="true" /></button>
      <div className="menu-pop" ref={pop}>
        <button type="button" className="top-btn" aria-expanded={account} aria-label={`${t('nav.account')}: ${company.name}`} onClick={() => setAccount(a => !a)}><UserRound size={18} aria-hidden="true" /><span>{company.name}</span></button>
        {account && <div>
          <div className="who"><strong>{user.name}</strong><span className="muted ltr">{user.email}</span><span className="muted">{user.role}</span></div>
          {!operator && <Link href="/admin/profile"><UserRound size={18} aria-hidden="true" />{t('page.profile')}</Link>}
          {companies.filter(c => c.id !== company.id).map(c => <button type="button" key={c.id} aria-label={`${t('nav.switch')}: ${c.name}`} onClick={async () => { if ((await send('/api/admin/companies', 'POST', { id: c.id }, '')).ok) window.location.assign('/admin') }}><Repeat size={18} aria-hidden="true" />{c.name}</button>)}
          <LanguageSwitch className="" />
          {operator ? <button type="button" onClick={leave}><LogOut size={18} aria-hidden="true" />{t('operator.leave')}</button> : <button type="button" onClick={async () => { await send('/api/admin/logout', 'POST', {}, ''); window.location.assign('/admin/login') }}><LogOut size={18} aria-hidden="true" />{t('nav.signOut')}</button>}
        </div>}
      </div>
    </header>
    {operator && <div className="visit"><span>{t('operator.visit', { name: company.name })}</span><button type="button" className="btn btn-small" onClick={leave}>{t('operator.leave')}</button></div>}
    <div className="shell" data-company={company.id}>
      <aside id="side" className={open ? 'side open' : 'side'}>
        <nav className="side-areas" aria-label={t('nav.areas')}>{areaLinks}</nav>
        <nav className="stack" aria-label={t('nav.sections')}>{area.groups.map((g, i) => <div className="group" key={g.label ?? i}>{g.label && <strong>{t(g.label)}</strong>}{g.items.map(item => <Link key={item.href} href={item.href} aria-current={here?.item.href === item.href ? 'page' : undefined}><Icon name={item.icon} />{t(item.label)}</Link>)}</div>)}</nav>
      </aside>
      <main id="page" className="page" key={locale}>{children}</main>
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
