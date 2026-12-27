import type { KeptList } from '@/lib/till-offline'
import type { Slip } from '@/lib/till-slip'

// What a till keeps on its own computer for when the internet goes down. Runs in the browser only.
//  - `erpello-till` (the browser's cache): the till's page, its files and the list of items. Signing out or signing in removes it.
//  - `erpello-kept:<company>` (local storage): sales made offline, until Erpello has them. They name no customer, and stay when
//    someone signs out: they are money in the drawer.
const CACHE = 'erpello-till', LIST = '/admin/till/list'
export type KeptSale = { ref: string; cashierId: string; shiftId: string; madeAt: string; total: number; body: Record<string, unknown>; lines: { name: string; quantity: number }[]; slip: Slip; error?: string }
const has = () => typeof caches !== 'undefined'

export async function forgetTill() { try { if (has()) await caches.delete(CACHE) } catch { /* nothing was kept */ } }
// Puts the page and its files aside. Again after each change of what the page shows, so what opens offline is never older than that.
export async function keepPage() {
  if (!has() || !('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register('/till-sw.js', { scope: '/admin/till' })
    const page = await fetch('/admin/till', { headers: { accept: 'text/html' } })
    if (!page.ok || page.redirected) return
    const cache = await caches.open(CACHE), html = await page.clone().text()
    const files = new Set([...html.matchAll(/\/(?:_next\/static|brand)\/[^"'\\\s?)]+\.(?:js|css|woff2|svg)/g)].map(m => m[0]))
    for (const e of performance.getEntriesByType('resource')) { const u = new URL(e.name); if (u.origin === location.origin && /^\/(_next\/static|brand)\//.test(u.pathname)) files.add(u.pathname) }
    await Promise.all([...files].map(async f => { if (!await cache.match(f)) await cache.add(f).catch(() => {}) }))
    await cache.put('/admin/till', page)
    for (const old of await cache.keys()) { const p = new URL(old.url).pathname; if (p.startsWith('/_next/static/') && !files.has(p)) await cache.delete(old) }
  } catch { /* the till works as before, only not offline */ }
}
export async function keepList(shiftId: string, res: Response) { try { if (has()) await (await caches.open(CACHE)).put(`${LIST}?${shiftId}`, res) } catch { /* no room */ } }
export async function keptList(shiftId: string): Promise<KeptList | null> { try { return has() ? await (await (await caches.open(CACHE)).match(`${LIST}?${shiftId}`))?.json() ?? null : null } catch { return null } }

const box = (company: string) => `erpello-kept:${company}`
export const shownId = () => document.querySelector<HTMLElement>('[data-company]')?.dataset.company ?? ''
export function keptSales(company = shownId()): KeptSale[] { try { const all = JSON.parse(localStorage.getItem(box(company)) ?? '[]'); return Array.isArray(all) ? all.filter(s => s?.ref) : [] } catch { return [] } }
// False when this computer has no room: the sale must not go ahead then.
function put(company: string, all: KeptSale[]) { try { localStorage.setItem(box(company), JSON.stringify(all)); return true } catch { return false } }
export const keepSale = (sale: KeptSale) => { const company = shownId(); return Boolean(company) && put(company, [...keptSales(company).filter(s => s.ref !== sale.ref), sale]) }
export const markSale = (ref: string, error: string | undefined) => put(shownId(), keptSales().map(s => (s.ref === ref ? { ...s, error } : s)))
export const removeSale = (ref: string) => put(shownId(), keptSales().filter(s => s.ref !== ref))
