'use client'
import { Banknote, Coins, CreditCard, Delete, Landmark, Maximize, Menu, NotebookPen, Plus, ReceiptText, Search, ShoppingBasket, UserRound, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CustomerPicker } from '@/components/customer-picker'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { PrintSheet } from '@/components/print-sheet'
import { Receipt } from '@/components/receipt'
import { useApproval, type Manager } from '@/components/use-approval'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { per, qty, scaleOf } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import { lbpText } from '@/lib/receivables'
import type { FoundCustomer } from '@/lib/receivables-server'
import { CHANGE, TENDERS, poundsDue, priceSale, settle, type Change, type Off, type Paid, type Settled, type Tender } from '@/lib/till'
import { NOTES, PAD_KEYS, centsTyped, countTyped, isCash, pressKey, priceAfter, type Key } from '@/lib/till-pad'
import type { Slip, TillItem } from '@/lib/till-server'
import { CashButton, PaidButton } from './drawer'

type Line = { key: string; item: TillItem; pack: Pack | null; quantity: number; price: number | null }
// `n`: the number on its tab. `at`: the line the number keys change.
type Cart = { ref: string; n: number; at: string; lines: Line[]; customer: FoundCustomer | null; off: Off }
type Done = { id: string; number: string; receipt: Slip; change: Settled['change'] }
type Paying = { paid: Paid; at: Tender; text: string; touched: boolean; change: Change; balance: { owed: number; ahead: number } | null }
type Mode = 'count' | 'off' | 'price'
const fresh = (n: number): Cart => ({ ref: crypto.randomUUID(), n, at: '', lines: [], customer: null, off: null })
const unit = (i: { productId: string; variantId: string | null }) => `${i.productId}:${i.variantId ?? ''}`
const listed = (l: Line) => l.item.prices.find(p => p.size === (l.pack?.size ?? null))?.price ?? 0
const step = (l: { item: TillItem; pack: Pack | null }) => l.pack?.size ?? scaleOf(l.item.measure)
const nextNumber = (all: Cart[]) => all.reduce((n, c) => Math.max(n, c.n), 0) + 1
// The sales in progress live in this browser, for this shift, so closing the tab loses nothing. (`now` and `held`: as they were kept before.)
function read(key: string): { sales: Cart[]; on: string } | null {
  try {
    const was = JSON.parse(localStorage.getItem(key) ?? 'null'), sales: Cart[] = (was?.sales ?? [was?.now, ...(was?.held ?? [])]).filter((c: Cart | undefined) => c?.ref).map((c: Cart, i: number) => ({ ...c, n: c.n ?? i + 1, at: c.at ?? '' }))
    return sales.length ? { sales, on: was.on ?? sales[0].ref } : null
  } catch { return null }
}
const METHODS: Record<Tender, typeof Banknote> = { CASH: Banknote, CASH_LBP: Coins, CARD: CreditCard, BANK_TRANSFER: Landmark, ACCOUNT: NotebookPen }
const EMPTY: Cart = { ref: '', n: 1, at: '', lines: [], customer: null, off: null }

function Keys({ onKey, dot, side }: { onKey: (k: Key) => void; dot: boolean; side: React.ReactNode[] }) {
  const { t } = useI18n(), key = (k: Key) => <button type="button" key={k} disabled={k === '.' && !dot} aria-label={k === 'back' ? t('till.erase') : undefined} onClick={() => onKey(k)}>{k === 'back' ? <Delete size={24} aria-hidden="true" /> : k}</button>
  return <div className="pad" role="group" aria-label={t('till.keys')}>{[0, 3, 6].map((from, i) => <div key={from}>{PAD_KEYS.slice(from, from + 3).map(key)}{side[i]}</div>)}<div>{key('.')}{key('0')}{key('back')}{side[3]}</div></div>
}

export function Till({ shift, rate, rules, managers, start, categories, canSetUp }: { shift: { id: string; number: string; register: string; location: string }; rate: number | null; rules: { step: number; vatBps: number; included: boolean }; managers: Manager[]; start: TillItem[]; categories: { id: string; name: string }[]; canSetUp: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), money = (n: number) => formatMoney(n, locale), store = `erpello-till-${shift.id}`
  const [sales, setSales] = useState<Cart[]>([EMPTY]), [on, setOn] = useState(''), [ready, setReady] = useState(false), [text, setText] = useState(''), [items, setItems] = useState(start), [category, setCategory] = useState(''), [none, setNone] = useState(false), [error, setError] = useState('')
  const [editing, setEditing] = useState<Line | null>(null), [offer, setOffer] = useState<{ percent: number | null; amount: number | null } | null>(null), [who, setWho] = useState(false), [paying, setPaying] = useState<Paying | null>(null), [done, setDone] = useState<Done | null>(null)
  const [pad, setPad] = useState<{ mode: Mode; text: string }>({ mode: 'count', text: '' }), [menu, setMenu] = useState(false), [showSale, setShowSale] = useState(false)
  const box = useRef<HTMLInputElement>(null), asked = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined), more = useRef<HTMLDivElement>(null)
  const cart = sales.find(c => c.ref === on) ?? sales[0], line = cart.lines.find(l => l.key === cart.at) ?? null
  const setCart = (next: (c: Cart) => Cart) => setSales(all => all.map(c => (c.ref === cart.ref ? next(c) : c)))
  useEffect(() => { const was = read(store); for (const k of Object.keys(localStorage)) if (k.startsWith('erpello-till-') && k !== store) localStorage.removeItem(k); const all = was?.sales ?? [fresh(1)]; setSales(all); setOn(was?.on ?? all[0].ref); setReady(true); return () => clearTimeout(timer.current) }, [store])
  useEffect(() => { document.querySelector('.till-cart [data-on]')?.scrollIntoView({ block: 'nearest' }) }, [cart.at, cart.lines.length, showSale])
  // After a sale the server sends the counts again.
  useEffect(() => { if (!category && !cart.customer) setItems(start) }, [start]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) localStorage.setItem(store, JSON.stringify({ sales, on })) }, [ready, store, sales, on])
  useEffect(() => { const out = (e: MouseEvent) => { if (!more.current?.contains(e.target as Node)) setMenu(false) }; document.addEventListener('mousedown', out); return () => document.removeEventListener('mousedown', out) }, [])

  const sums = useMemo(() => priceSale(cart.lines.map(l => ({ quantity: l.quantity, unitPrice: l.price ?? listed(l), listPrice: listed(l), pack: l.pack, measure: l.item.measure, vatBps: l.item.taxable ? rules.vatBps : 0 })), cart.off, rules.included), [cart, rules])
  const get = async (query: URLSearchParams) => {
    try { const res = await fetch(`/api/admin/till/items?${query}`, { headers: shownCompany() }), data = await res.json(); if (res.ok) return data.items; if (data.code === 'NO_SHIFT') router.refresh(); setError(data.error || t('error.generic')) } catch { setError(t('error.network')) }
    return null
  }
  // What the tiles show: a word that was typed, or the chosen category; with this sale's customer's prices.
  const show = async (q: string, take: boolean, inside = category, customer = cart.customer) => {
    clearTimeout(timer.current); const mine = ++asked.current; setError('')
    if (!q.trim() && !inside && !customer) { setItems(start); return setNone(false) }
    const found: TillItem[] | null = await get(new URLSearchParams({ q, customer: customer?.id ?? '', category: q.trim() ? '' : inside }))
    if (mine !== asked.current || !found) return
    if (take && found.length === 1) return add(found[0])
    setItems(found); setNone(!found.length)
  }
  const choose = (id: string) => { setCategory(id); setText(''); void show('', false, id) }
  // One more of it, or one more pack when a pack's barcode was scanned.
  const add = (item: TillItem) => {
    const pack = item.pack ? item.packs.find(p => p.name === item.pack!.name) ?? null : null, searched = Boolean(text.trim())
    asked.current++; clearTimeout(timer.current); setText(''); setNone(false); setError(''); setPad(p => ({ ...p, text: '' })); if (matchMedia('(hover: hover)').matches) box.current?.focus()
    setCart(c => { const same = c.lines.find(l => unit(l.item) === unit(item) && l.pack?.name === pack?.name && l.price === null), key = same?.key ?? crypto.randomUUID(); return { ...c, at: key, lines: same ? c.lines.map(l => (l === same ? { ...l, quantity: l.quantity + step(l) } : l)) : [...c.lines, { key, item, pack, quantity: step({ item, pack }), price: null }] } })
    if (searched) void show('', false)
  }
  // Today's prices for what is in the sale: after a price changed, or for the customer's own list.
  const reprice = async (next: Cart) => {
    const put = (c: Cart) => setSales(all => all.map(x => (x.ref === c.ref ? c : x)))
    if (!next.lines.length) return put(next)
    const now: Pick<TillItem, 'productId' | 'variantId' | 'taxable' | 'packs' | 'prices'>[] | null = await get(new URLSearchParams([['customer', next.customer?.id ?? ''], ...[...new Set(next.lines.map(l => unit(l.item)))].map(u => ['item', u])]))
    if (now) put({ ...next, lines: next.lines.flatMap(l => { const p = now.find(x => unit(x) === unit(l.item)); if (!p) return []; const with_ = { ...l, item: { ...l.item, taxable: p.taxable, packs: p.packs, prices: p.prices }, pack: l.pack && (p.packs.find(k => k.name === l.pack!.name && k.size === l.pack!.size) ?? null) }; return [{ ...with_, price: with_.price !== null && with_.price < listed(with_) ? with_.price : null }] }) })
  }
  const setCustomer = (customer: FoundCustomer | null) => { void reprice({ ...cart, customer }); void show(text, false, category, customer) }
  const change = (key: string, next: Partial<Line>) => setCart(c => ({ ...c, lines: c.lines.flatMap(l => { const now = l.key === key ? { ...l, ...next } : l; return now.quantity > 0 ? [now] : [] }) }))
  // Another sale beside this one, or back to one that waits.
  const open = (c: Cart) => { setOn(c.ref); setPad({ mode: 'count', text: '' }); setText(''); setError(''); if (c.customer?.id !== cart.customer?.id) void show('', false, category, c.customer); void reprice(c) }
  const another = () => { const c = sales.find(x => !x.lines.length && !x.customer) ?? fresh(nextNumber(sales)); if (!sales.includes(c)) setSales([...sales, c]); open(c); box.current?.focus() }
  // A sale is over, or dropped: its tab goes, and an empty one is ready.
  const drop = () => { const rest = sales.filter(c => c.ref !== cart.ref), next = rest.find(c => !c.lines.length && !c.customer) ?? fresh(rest.length ? nextNumber(rest) : 1); setSales(rest.includes(next) ? rest : [...rest, next]); setOn(next.ref); setPad({ mode: 'count', text: '' }); if (cart.customer) void show('', false, category, null) }
  const press = (k: Key) => {
    if (!line) return
    if (k === 'back' && !pad.text) return change(line.key, { quantity: 0 })
    const scale = scaleOf(line.item.measure), next = pressKey(pad.text, k, pad.mode !== 'count' ? 2 : line.pack || scale === 1 ? 0 : 3)
    if (pad.mode === 'off' && Number(next) > 100) return
    setPad({ ...pad, text: next })
    if (pad.mode === 'count') return change(line.key, { quantity: countTyped(next, scale, line.pack?.size ?? null) ?? (next ? line.quantity : step(line)) })
    const price = pad.mode === 'off' ? priceAfter(listed(line), Number(next || 0)) : next ? centsTyped(next) : null
    change(line.key, { price: price !== null && price < listed(line) ? price : null })
  }

  const checkout = async () => {
    setError(''); setMenu(false); let balance = null
    if (cart.customer) try { const res = await fetch(`/api/admin/till/customers?id=${cart.customer.id}`, { headers: shownCompany() }); if (res.ok) balance = await res.json() } catch { /* shown as unknown; the server looks again */ }
    setPaying({ paid: { CASH: sums.total }, at: 'CASH', text: '', touched: false, change: 'BOTH', balance })
  }
  let plan: Settled | null = null, trouble = ''
  if (paying) try { plan = settle(sums.total, paying.paid, { rate, step: rules.step, change: paying.change }) } catch { trouble = t('till.err.over') }
  const sell = async (e: React.FormEvent) => {
    e.preventDefault(); if (!paying || !plan || plan.left) return
    const res = await send('/api/admin/till/sales', 'POST', { clientRef: cart.ref, customerId: cart.customer?.id ?? null, discount: cart.off, total: sums.total, rate, paid: paying.paid, change: paying.change, lines: cart.lines.map(l => ({ productId: l.item.productId, variantId: l.item.variantId, measure: l.item.measure, pack: l.pack, quantity: l.quantity, unitPrice: l.price ?? listed(l), lowered: l.price !== null })) })
    if (res.ok) { setPaying(null); setDone({ ...res.data, change: plan.change }); drop(); setShowSale(false); return router.refresh() }
    setError(res.error ?? '')
    if (res.code === 'CHANGED') { setPaying(null); void reprice(cart).then(() => setError(res.error ?? '')); router.refresh() }
    if (res.code === 'NO_SHIFT') router.refresh()
  }
  const pay = (next: Partial<Paying>) => { setError(''); setPaying(p => p && { ...p, ...next }) }
  const amountIn = (m: Tender, cents: number) => (m === 'CASH_LBP' ? poundsDue(cents, rate!, rules.step) : cents)
  // A way to pay takes all of it; once an amount was typed, what is still to pay.
  const payBy = (m: Tender) => { const p = paying!; if (p.touched && p.paid[m] != null) return pay({ at: m, text: '' }); const rest = p.touched && plan?.left; pay(rest ? { at: m, text: '', paid: { ...p.paid, [m]: amountIn(m, rest) } } : { at: m, text: '', touched: false, paid: { [m]: amountIn(m, sums.total) } }) }
  const type = (k: Key) => { const p = paying!, text = pressKey(p.text, k, p.at === 'CASH_LBP' ? 0 : 2); pay({ text, touched: true, paid: { ...p.paid, [p.at]: p.at === 'CASH_LBP' ? Number(text || 0) : centsTyped(text) } }) }
  const hand = (n: number) => { const p = paying!; pay({ text: '', touched: true, paid: { ...p.paid, [p.at]: (p.touched ? p.paid[p.at] ?? 0 : 0) + n } }) }
  const unpay = (m: Tender) => { const paid = { ...paying!.paid }; delete paid[m]; pay({ paid, touched: true, text: '', at: TENDERS.find(x => paid[x] != null) ?? 'CASH' }) }

  const label = (i: TillItem) => <><bdi>{i.name}</bdi>{i.size && <> · <bdi>{i.size}</bdi></>}</>, name = (c: Cart) => (c.customer ? <bdi>{c.customer.name}</bdi> : t('till.saleN', { n: c.n })), colour = (id: string | null) => { const i = categories.findIndex(c => c.id === id); return i < 0 ? 'none' : String(i % 7) }
  const inSale = (i: TillItem) => cart.lines.filter(l => unit(l.item) === unit(i)).reduce((n, l) => n + l.quantity, 0)
  const ways = TENDERS.filter(m => (m !== 'CASH_LBP' || rate) && (m !== 'ACCOUNT' || cart.customer)), changeText = (c: { usd: number; lbp: number }) => [...(c.usd ? [money(c.usd)] : []), ...(c.lbp ? [lbpText(c.lbp)] : [])].join(' + ') || money(0)
  const bad = error && <p className="note note-bad" role="alert">{error}</p>, mode = (m: Mode, text: string) => <button type="button" key={m} className="fn" aria-pressed={pad.mode === m} onClick={() => setPad({ mode: m, text: '' })}>{text}</button>
  const lines = (small?: boolean) => <ul className="till-lines">{cart.lines.map((l, i) => { const at = sums.lines[i], chosen = !small && l.key === line?.key; return <li key={l.key} data-on={chosen ? '' : undefined}>
    <button type="button" className="till-line" disabled={small} aria-pressed={small ? undefined : chosen} onClick={() => { setCart(c => ({ ...c, at: l.key })); setPad({ mode: 'count', text: '' }) }}><strong>{label(l.item)}</strong><strong>{money(at.total + at.discount)}</strong><small>{l.pack ? <>{l.quantity / l.pack.size} <bdi>{l.pack.name}</bdi></> : qty(t, l.quantity, l.item.measure)}{' \u00d7 '}{money(l.price ?? listed(l))}{!l.pack && <> {per(t, l.item.measure)}</>}{l.price !== null && <> · {t('till.was', { price: money(listed(l)) })}</>}</small></button>
    {chosen && <div className="till-count"><button type="button" aria-label={`${t('till.less')}: ${l.item.name}`} onClick={() => { setPad({ ...pad, text: '' }); change(l.key, { quantity: Math.max(0, l.quantity - step(l)) }) }}>{'\u2212'}</button><button type="button" aria-label={`${t('till.more')}: ${l.item.name}`} onClick={() => { setPad({ ...pad, text: '' }); change(l.key, { quantity: l.quantity + step(l) }) }}>{'+'}</button><button type="button" className="text" aria-label={`${t('common.edit')}: ${l.item.name}`} onClick={() => setEditing(l)}>{t('common.edit')}</button></div>}</li> })}</ul>

  return <div className="till-app">
    <header className="till-bar">
      <Link href="/admin" className="till-home" aria-label={t('nav.home')}><img src="/brand/erpello-mark-reversed.svg" alt="" /></Link>
      <div className="till-tabs" role="group" aria-label={t('till.open.sales')}>{sales.map(c => <button key={c.ref || 'first'} type="button" aria-pressed={c.ref === cart.ref} disabled={Boolean(paying)} onClick={() => open(c)}>{name(c)}{c.ref === cart.ref ? sums.total > 0 && <small>{money(sums.total)}</small> : c.lines.length > 0 && <small>{t('till.heldItems', { n: c.lines.length })}</small>}</button>)}<button type="button" className="plus" aria-label={t('till.newSale')} disabled={!ready || Boolean(paying)} onClick={another}><Plus size={18} aria-hidden="true" /></button></div>
      <label className="till-find"><Search size={18} aria-hidden="true" /><input id="till-find" ref={box} type="search" dir="auto" autoComplete="off" autoFocus aria-label={t('stock.find')} value={text} placeholder={t('till.find')} disabled={Boolean(paying)} onChange={e => { const q = e.target.value; setText(q); clearTimeout(timer.current); timer.current = setTimeout(() => void show(q, false), 300) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void show(text, true) } }} /></label>
      <h1><i aria-hidden="true" />{shift.register}</h1>
      <div className="menu-pop" ref={more} onKeyDown={e => { if (e.key === 'Escape') setMenu(false) }}><button type="button" className="till-more" aria-expanded={menu} onClick={() => setMenu(m => !m)}><Menu size={20} aria-hidden="true" /><span>{t('nav.menu')}</span></button>
        {menu && <div><div className="who"><strong><bdi>{shift.location}</bdi></strong><Link href={`/admin/till/shifts/${shift.id}`} className="ltr">{shift.number}</Link><span className="muted">{rate ? t('till.rateNow', { rate: rate.toLocaleString('en-US') }) : canSetUp && <Link href="/admin/till/setup">{t('till.setRate')}</Link>}</span></div>
          <CashButton managers={managers} rate={rate} /><PaidButton rate={rate} /><Link href="/admin/till/sales">{t('till.salesAndReturns')}</Link><button type="button" onClick={() => { setMenu(false); void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()) }}><Maximize size={18} aria-hidden="true" />{t('till.fullscreen')}</button><Link href={`/admin/till/shifts/${shift.id}`}>{t('till.close')}</Link></div>}</div>
    </header>

    {paying ? <form className="till-paying" onSubmit={sell}>
      <section><h2>{t('till.pick')}</h2><div className="till-ways">{ways.map(m => { const I = METHODS[m]; return <button key={m} type="button" aria-pressed={paying.at === m && paying.paid[m] != null} onClick={() => payBy(m)}><I size={24} aria-hidden="true" /><span>{t(`till.method.${m}`)}{m === 'ACCOUNT' && paying.balance && <small>{paying.balance.ahead ? t('receivables.ahead', { amount: money(paying.balance.ahead) }) : t('receivables.owes', { amount: money(paying.balance.owed) })}</small>}</span></button> })}</div></section>
      <section><p className="till-due"><span>{t('till.due')}</span><strong>{money(sums.total)}</strong>{rate && <span className="ltr">{lbpText(poundsDue(sums.total, rate, rules.step))}</span>}</p>
        <ul className="till-paid">{ways.filter(m => paying.paid[m] != null).map(m => { const I = METHODS[m], own = { id: `pay-${m}`, 'aria-label': t(`till.method.${m}`), onFocus: () => pay({ at: m, text: '' }) }; return <li key={m} data-on={m === paying.at ? '' : undefined}><I size={22} aria-hidden="true" /><span>{t(`till.method.${m}`)}</span>{m === 'CASH_LBP' ? <NumInput {...own} value={paying.paid[m]} onValue={n => pay({ touched: true, at: m, text: '', paid: { ...paying.paid, [m]: n ?? 0 } })} /> : <MoneyInput {...own} cents={paying.paid[m]} onCents={n => pay({ touched: true, at: m, text: '', paid: { ...paying.paid, [m]: n ?? 0 } })} />}<button type="button" aria-label={`${t('till.remove')}: ${t(`till.method.${m}`)}`} onClick={() => unpay(m)}><X size={18} aria-hidden="true" /></button></li> })}</ul>
        <p role="status" className="till-left" data-state={trouble || plan?.left ? 'left' : plan?.change ? 'change' : 'exact'}>{trouble || (plan?.left ? t('till.left', { amount: money(plan.left) }) : plan?.change ? <><span>{t('till.change')}</span><strong>{changeText(plan.change)}</strong></> : t('till.exact'))}</p>
        {plan?.change && rate && <div className="field till-changein"><label htmlFor="pay-change">{t('till.changeIn')}</label><select id="pay-change" value={paying.change} onChange={e => pay({ change: e.target.value as Change })}>{CHANGE.map(c => <option key={c} value={c}>{t(`till.changeIn.${c}`)}</option>)}</select></div>}
        {bad}<Keys onKey={type} dot={paying.at !== 'CASH_LBP'} side={isCash(paying.at) ? NOTES[paying.at].map(n => <button type="button" key={n} className="note-key" onClick={() => hand(n)}>{`+${paying.at === 'CASH' ? `$${n / 100}` : n.toLocaleString('en-US')}`}</button>) : []} /></section>
      <section className="till-review"><h2>{name(cart)}</h2>{lines(true)}<div><button type="button" className="btn" onClick={() => { setPaying(null); setError('') }}>{t('till.back')}</button><button className="btn btn-main" disabled={busy || !plan || plan.left > 0}>{t('till.finish')}</button></div></section>
    </form>

    : <div className="till" data-sale={showSale ? '' : undefined}>
      {categories.length > 0 && <nav className="till-cats" aria-label={t('page.categories')}><button type="button" className="all" aria-pressed={!category} onClick={() => choose('')}><ShoppingBasket size={22} aria-hidden="true" />{t('till.all')}</button>{categories.map(c => <button key={c.id} type="button" data-colour={colour(c.id)} aria-pressed={category === c.id} onClick={() => choose(c.id)}><bdi>{c.name}</bdi></button>)}</nav>}
      <section className="till-shelf">{!paying && bad}{none ? <p role="status">{t('stock.find.none')}</p> : <ul className="till-items" aria-label={t('till.items')}>{items.map(i => { const count = inSale(i); return <li key={unit(i) + (i.pack?.name ?? '')}><button type="button" data-on={count ? '' : undefined} data-out={i.tracked && i.free <= 0 ? '' : undefined} onClick={() => add(i)}><span className="pic" data-colour={colour(i.category)} aria-hidden="true">{i.photo ? <img src={`/api/files/${i.photo}`} alt="" loading="lazy" /> : [...i.name.trim()].slice(0, 2).join('')}</span>{count > 0 && <b className="ltr">{qty(t, count, i.measure)}</b>}<strong>{label(i)}{i.pack && <> · <bdi>{i.pack.name}</bdi></>}</strong><span className="foot"><strong>{money(i.prices.find(p => p.size === (i.pack ? i.packs.find(k => k.name === i.pack!.name)?.size : null))?.price ?? 0)}</strong>{i.tracked && <small>{i.free > 0 ? t('till.stock', { n: qty(t, i.free, i.measure) }) : t('till.stock.none')}</small>}</span></button></li> })}</ul>}</section>
      <section className="till-cart" aria-label={t('till.sale')}>
        <div className="till-who"><span aria-hidden="true"><UserRound size={20} /></span><div>{cart.customer ? <><strong><bdi>{cart.customer.name}</bdi></strong><small>{cart.customer.owed > 0 ? t('receivables.owes', { amount: money(cart.customer.owed) }) : <span className="ltr">{cart.customer.code}</span>}</small></> : <strong>{t('till.walkIn')}</strong>}</div><button type="button" className="btn btn-small" onClick={() => setWho(true)}>{t(cart.customer ? 'till.changeCustomer' : 'till.addCustomer')}</button></div>
        {cart.lines.length ? lines() : <div className="till-empty"><ShoppingBasket size={36} aria-hidden="true" /><p>{t('till.empty')}</p></div>}
        <dl className="totals">{(sums.discount > 0 || (sums.vat > 0 && !rules.included)) && <div><dt>{t('till.subtotal')}</dt><dd>{money(sums.subtotal)}</dd></div>}{sums.discount > 0 && <div><dt>{t('till.discount')}</dt><dd>{money(-sums.discount)}</dd></div>}{sums.vat > 0 && <div><dt>{t(rules.included ? 'till.vatInside' : 'invoices.vat', { percent: rules.vatBps / 100 })}</dt><dd>{money(sums.vat)}</dd></div>}{rate && sums.total > 0 && <div><dt>{t('invoices.inPounds')}</dt><dd className="ltr">{lbpText(poundsDue(sums.total, rate, rules.step))}</dd></div>}</dl>
        <div className="till-acts"><button type="button" disabled={!cart.lines.length} onClick={() => setOffer({ percent: cart.off?.percent ?? null, amount: cart.off?.amount ?? null })}>{t('till.discount')}</button><Link href="/admin/till/sales"><ReceiptText size={16} aria-hidden="true" />{t('till.return')}</Link><button type="button" disabled={!cart.lines.length} onClick={another}>{t('till.hold')}</button><button type="button" disabled={!cart.lines.length && !cart.customer && sales.length < 2} onClick={drop}>{t('till.clear')}</button></div>
        <Keys onKey={press} dot={pad.mode !== 'count' || Boolean(line && !line.pack && scaleOf(line.item.measure) > 1)} side={[mode('count', t('stock.quantity')), mode('off', t('invoices.off')), mode('price', t('bills.price')), <button type="button" key="x" className="fn" disabled={!line} onClick={() => line && change(line.key, { quantity: 0 })}>{t('till.remove')}</button>]} />
        <button type="button" className="till-pay" disabled={!ready || !sums.total} aria-label={t('till.pay')} onClick={() => void checkout()}><span>{t('till.pay')}</span><span>{money(sums.total)}</span></button></section>
      <button type="button" className="till-switch" onClick={() => setShowSale(s => !s)}>{showSale ? t('till.items') : <><span>{t('till.seeSale')}</span><span>{money(sums.total)}</span></>}</button>
    </div>}

    {who && <Dialog title={t('invoices.customer')} onClose={() => setWho(false)}><CustomerPicker chosen={cart.customer} url="/api/admin/till/customers" onPick={c => { setCustomer(c); if (c) setWho(false) }} /><div className="row"><button type="button" className="btn" onClick={() => setWho(false)}>{t('common.close')}</button></div></Dialog>}
    {editing && <Dialog title={editing.item.name} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); change(editing.key, editing); setEditing(null) }}>
      <div className="grid2">{editing.item.packs.length > 0 && <div className="field"><label htmlFor="line-pack">{t('till.soldBy')}</label><select id="line-pack" value={editing.pack?.name ?? ''} onChange={e => { const pack = editing.item.packs.find(p => p.name === e.target.value) ?? null; setEditing({ ...editing, pack, quantity: step({ item: editing.item, pack }), price: null }) }}><option value="">{t('packs.piece')}</option>{editing.item.packs.map(p => <option key={p.name} value={p.name}>{t('packs.of', { name: p.name, size: qty(t, p.size, editing.item.measure) })}</option>)}</select></div>}
        <div className="field"><label htmlFor="line-count">{t('stock.quantity')}</label>{editing.pack ? <NumInput id="line-count" value={editing.quantity / editing.pack.size} empty={0} onValue={n => setEditing({ ...editing, quantity: (n ?? 0) * editing.pack!.size })} /> : <QtyInput id="line-count" measure={editing.item.measure} value={editing.quantity} empty={0} onValue={n => setEditing({ ...editing, quantity: n ?? 0 })} />}</div>
        <div className="field"><label htmlFor="line-price">{t('bills.price')}</label><MoneyInput id="line-price" cents={editing.price ?? listed(editing)} onCents={n => setEditing({ ...editing, price: n === null || n >= listed(editing) ? null : n })} /><small>{t('till.price.hint', { price: money(listed(editing)) })}</small></div></div>
      <div className="row"><button className="btn btn-main">{t('common.save')}</button><button type="button" className="btn btn-danger" onClick={() => { change(editing.key, { quantity: 0 }); setEditing(null) }}>{t('till.remove')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {offer && <Dialog title={t('till.discount')} onClose={() => setOffer(null)}><form className="stack" onSubmit={e => { e.preventDefault(); setCart(c => ({ ...c, off: offer.percent ? { percent: Math.min(100, offer.percent) } : offer.amount ? { amount: offer.amount } : null })); setOffer(null) }}>
      <div className="grid2"><div className="field"><label htmlFor="off-percent">{t('invoices.off')}</label><NumInput id="off-percent" decimals value={offer.percent} onValue={percent => setOffer({ percent, amount: null })} /></div><div className="field"><label htmlFor="off-amount">{t('till.offAmount')}</label><MoneyInput id="off-amount" cents={offer.amount} onCents={amount => setOffer({ percent: null, amount })} /></div></div>
      <div className="row"><button className="btn btn-main">{t('common.save')}</button><button type="button" className="btn" onClick={() => setOffer(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {done && <Dialog title={t('till.done', { number: done.number })} onClose={() => setDone(null)}>{done.change && <p className="till-left" data-state="change"><span>{t('till.change')}</span><strong>{changeText(done.change)}</strong></p>}
      <div className="till-after"><button type="button" className="btn btn-main" autoFocus onClick={() => { setDone(null); setTimeout(() => box.current?.focus()) }}>{t('till.next')}</button><PrintSheet label={t('till.print')}><Receipt slip={done.receipt} /></PrintSheet><Link className="btn" href={`/admin/till/sales/${done.id}`}>{t('till.see')}</Link></div></Dialog>}
    {approval}
  </div>
}
