'use client'
import { Banknote, Coins, CreditCard, Delete, Gift, Landmark, Maximize, Menu, NotebookPen, Plus, ReceiptText, Repeat2, Search, ShoppingBasket, Star, UserRound, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BackLines, worthOf, type BackLine, type Backs } from '@/components/back-lines'
import { CustomerPicker } from '@/components/customer-picker'
import { Dialog } from '@/components/dialog'
import { NewGiftCard } from '@/components/gift-card'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { PrintSheet } from '@/components/print-sheet'
import { Receipt } from '@/components/receipt'
import { KeptNotes, isDown, useKept } from '@/components/till-kept'
import { Serials } from '@/components/serials'
import { SellerSelect } from '@/components/seller'
import { useApproval, type Manager } from '@/components/use-approval'
import { shownCompany } from '@/components/use-send'
import { cleanCard, cleanCode } from '@/lib/codes'
import { useI18n } from '@/lib/i18n/client'
import { VAT, printed, printedLabel, type FeeRow, type TaxRow } from '@/lib/lists'
import { per, qty, scaleOf } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import { clockIn, promote, type Promo } from '@/lib/promotions'
import { lbpText } from '@/lib/receivables'
import type { FoundCustomer } from '@/lib/receivables-server'
import type { Seller } from '@/lib/salespeople-server'
import { CHANGE, TENDERS, poundsDue, poundsOut, priceSale, settle, type Change, type Off, type Paid, type Settled, type Tender } from '@/lib/till'
import { keepList, keepPage, keptList, type KeptSale } from '@/lib/till-device'
import { LATE_METHODS, findKept, lateNumber, type KeptItem, type KeptList } from '@/lib/till-offline'
import { NOTES, PAD_KEYS, centsTyped, countTyped, isCash, pressKey, priceAfter, type Key } from '@/lib/till-pad'
import type { TillItem } from '@/lib/till-server'
import { writeSlip, type Slip, type SlipCompany } from '@/lib/till-slip'
import { taxParts } from '@/lib/vat'
import type { ScaleRule } from '@/lib/scale-labels'
import { CashButton, PaidButton } from './drawer'

type Line = { key: string; item: TillItem; pack: Pack | null; quantity: number; price: number | null; codes?: string[] }
// `n`: the number on its tab. `at`: the line the number keys change. `seller`: who makes the sale, once someone chose.
type Cart = { ref: string; n: number; at: string; lines: Line[]; customer: FoundCustomer | null; off: Off; reason?: string; fees?: string[]; code?: { code: string; off: Off } | null; seller?: string; trade?: Trade | null }
// An exchange: what comes back of an earlier sale, taken off this one.
type Trade = { saleId: string; number: string; total: number; reason: string; lines: { id: string; quantity: number; goods: boolean; serials?: string[] }[] }
type Trading = Backs & { number: string; sale: { saleId: string; number: string; vatIncluded: boolean; lines: BackLine[] } | null }
type Card = { code: string; last4: string; left: number }
type Done = { id: string | null; card: { last4: string; left: number } | null; number: string; receipt: Slip; change: Settled['change']; points?: number | null }
type Paying = { paid: Paid; at: Tender; text: string; touched: boolean; change: Change; card: Card | null; balance: { owed: number; ahead: number; points: number } | null }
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
const METHODS: Record<Tender, typeof Banknote> = { CASH: Banknote, CASH_LBP: Coins, CARD: CreditCard, BANK_TRANSFER: Landmark, ACCOUNT: NotebookPen, GIFT_CARD: Gift, POINTS: Star }
const EMPTY: Cart = { ref: '', n: 1, at: '', lines: [], customer: null, off: null }

// A photo that can't be loaded, as without internet, leaves the two letters.
function Photo({ file, letters }: { file: string | null; letters: string }) {
  const [gone, setGone] = useState(false)
  return file && !gone ? <img src={`/api/files/${file}`} alt="" loading="lazy" onError={() => setGone(true)} /> : <>{letters}</>
}
function Keys({ onKey, dot, side }: { onKey: (k: Key) => void; dot: boolean; side: React.ReactNode[] }) {
  const { t } = useI18n(), key = (k: Key) => <button type="button" key={k} disabled={k === '.' && !dot} aria-label={k === 'back' ? t('till.erase') : undefined} onClick={() => onKey(k)}>{k === 'back' ? <Delete size={24} aria-hidden="true" /> : k}</button>
  return <div className="pad" role="group" aria-label={t('till.keys')}>{[0, 3, 6].map((from, i) => <div key={from}>{PAD_KEYS.slice(from, from + 3).map(key)}{side[i]}</div>)}<div>{key('.')}{key('0')}{key('back')}{side[3]}</div></div>
}

// `rules.off`: the most this cashier may take off without a manager, in %. `rules.points`: the fewest points that can be used at once, if the
// company has points.
export function Till({ shift, cashier, company, rate, rules, managers, start, categories, promos, fees, reasons, people, canSetUp }: { shift: { id: string; number: string; register: string; location: string; locationId: string }; cashier: { id: string; name: string }; company: SlipCompany; rate: number | null; rules: { step: number; included: boolean; taxes: TaxRow[]; off: number; codes: boolean; giftCards: boolean; points: number | null; scale: ScaleRule | null; quick: boolean; exchange: boolean; gifts: boolean }; managers: Manager[]; start: TillItem[]; categories: { id: string; name: string }[]; promos: Promo[]; fees: FeeRow[]; reasons: { id: string; name: string }[]; people: Seller[]; canSetUp: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), money = (n: number) => formatMoney(n, locale), store = `erpello-till-${shift.id}`
  const [sales, setSales] = useState<Cart[]>([EMPTY]), [on, setOn] = useState(''), [ready, setReady] = useState(false), [text, setText] = useState(''), [items, setItems] = useState(start), [category, setCategory] = useState(''), [none, setNone] = useState(false), [error, setError] = useState('')
  const [editing, setEditing] = useState<Line | null>(null), [offer, setOffer] = useState<{ percent: number | null; amount: number | null; code: string } | null>(null), [scan, setScan] = useState<string | null>(null), [who, setWho] = useState(false), [paying, setPaying] = useState<Paying | null>(null), [done, setDone] = useState<Done | null>(null)
  const [pad, setPad] = useState<{ mode: Mode; text: string }>({ mode: 'count', text: '' }), [menu, setMenu] = useState(false), [feeing, setFeeing] = useState(false), [showSale, setShowSale] = useState(false)
  const [trading, setTrading] = useState<Trading | null>(null), [quick, setQuick] = useState<{ barcode: string; name: string; price: number | null; quantity: number | null } | null>(null)
  const box = useRef<HTMLInputElement>(null), asked = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined), more = useRef<HTMLDivElement>(null)
  const kept = useKept(cashier.id, () => router.refresh()), { down, setDown } = kept, list = useRef<KeptList | null>(null), [listAt, setListed] = useState<string | null>(null)
  const cart = sales.find(c => c.ref === on) ?? sales[0], line = cart.lines.find(l => l.key === cart.at) ?? null
  const setCart = (next: (c: Cart) => Cart) => setSales(all => all.map(c => (c.ref === cart.ref ? next(c) : c)))
  useEffect(() => { const was = read(store); for (const k of Object.keys(localStorage)) if (k.startsWith('erpello-till-') && k !== store) localStorage.removeItem(k); const all = was?.sales ?? [fresh(1)]; setSales(all); setOn(was?.on ?? all[0].ref); setReady(true); return () => clearTimeout(timer.current) }, [store])
  // What the till needs without internet: its page whenever that changed, and everything on sale, every quarter of an hour.
  const page = JSON.stringify([shift, rate, rules, company, managers, categories, promos, fees, reasons, people])
  useEffect(() => { void keepPage() }, [page])
  useEffect(() => {
    let over = false; const have = (l: KeptList | null) => { if (l && !over) { list.current = l; setListed(l.at) } }
    const load = async () => { try { const res = await fetch('/api/admin/till/list', { headers: shownCompany() }); if (!res.ok) return; await keepList(shift.id, res.clone()); have(await res.json()) } catch { if (!list.current) have(await keptList(shift.id)) } }
    void keptList(shift.id).then(l => { if (!list.current) have(l) }); void load(); const again = setInterval(() => void load(), 15 * 60_000)
    return () => { over = true; clearInterval(again) }
  }, [shift.id])
  useEffect(() => { document.querySelector('.till-cart [data-on]')?.scrollIntoView({ block: 'nearest' }) }, [cart.at, cart.lines.length, showSale])
  // After a sale the server sends the counts again.
  useEffect(() => { if (!category && !cart.customer && !text) setItems(start) }, [start]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) localStorage.setItem(store, JSON.stringify({ sales, on })) }, [ready, store, sales, on])
  useEffect(() => { const out = (e: MouseEvent) => { if (!more.current?.contains(e.target as Node)) setMenu(false) }; document.addEventListener('mousedown', out); return () => document.removeEventListener('mousedown', out) }, [])

  // Promotions begin and end by themselves, so the time is looked at again and again.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const again = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(again) }, [])
  const cuts = useMemo(() => promote(cart.lines.map(l => ({ productId: l.item.productId, categories: l.item.categories ?? [], quantity: l.quantity, unitPrice: l.price ?? listed(l), pack: l.pack, measure: l.item.measure, lowered: l.price !== null })), promos, clockIn(company.timeZone, now)), [cart, promos, now, company.timeZone])
  const usual = cart.customer?.salespersonId, seller = cart.seller ?? (people.some(p => p.id === usual) ? usual! : people.find(p => p.userId === cashier.id)?.id ?? '')
  // Fees: those of every sale, until the cashier chose for this one. `taxOf`: a product's tax, or the company's usual one.
  const chosen = useMemo(() => fees.filter(f => (cart.fees ? cart.fees.includes(f.id) : f.always)), [cart.fees, fees]), taxOf = (id?: string | null) => rules.taxes.find(x => x.id === (id ?? VAT)) ?? rules.taxes.find(x => x.id === VAT)!
  const sums = useMemo(() => priceSale(cart.lines.map((l, i) => ({ cut: cuts[i]?.cut,  quantity: l.quantity, unitPrice: l.price ?? listed(l), listPrice: listed(l), pack: l.pack, measure: l.item.measure, vatBps: taxOf(l.item.tax).bps })), cart.code?.off ?? cart.off, rules.included, chosen.map(f => ({ ...f, vatBps: taxOf(f.taxId).bps }))), [cart, cuts, rules, chosen]) // eslint-disable-line react-hooks/exhaustive-deps
  const taxed = cart.lines.length ? [...cart.lines.map((l, i) => ({ ...sums.lines[i], tax: taxOf(l.item.tax) })), ...chosen.map((f, i) => ({ ...sums.fees[i], tax: taxOf(f.taxId) }))].map(({ tax, ...l }) => ({ ...l, vatBps: tax.bps, taxName: printed(tax) })) : [], net = cart.lines.length ? sums.total - (cart.trade?.total ?? 0) : 0, due = Math.max(0, net), over = Math.max(0, -net)
  const get = async (query: URLSearchParams): Promise<TillItem[] | null> => {
    try { const res = await fetch(`/api/admin/till/items?${query}`, { headers: shownCompany() }), data = await res.json(); if (res.ok) return data.items; if (isDown(res.status)) return setDown(true), offline(query); if (data.code === 'NO_SHIFT') router.refresh(); setError(data.error || t('error.generic')) } catch { setDown(true); return offline(query) }
    return null
  }
  // The same from the list on this computer, at the usual prices.
  const offline = (query: URLSearchParams): TillItem[] | null => {
    const all: KeptItem[] = list.current?.items ?? [], wanted = query.getAll('item')
    if (query.get('customer')) { setError(t('till.offline.who')); return null }
    return wanted.length ? all.filter(i => wanted.includes(unit(i))) : findKept(all, query.get('q') ?? '', query.get('category') ?? '', rules.scale)
  }
  // What the tiles show: a word that was typed, or the chosen category; with this sale's customer's prices.
  const show = async (q: string, take: boolean, inside = category, customer = cart.customer) => {
    clearTimeout(timer.current); const mine = ++asked.current; setError('')
    if (!q.trim() && !inside && !customer) { setItems(start.length || !list.current ? start : findKept(list.current.items, '')); return setNone(false) }
    const found: TillItem[] | null = await get(new URLSearchParams({ q, customer: customer?.id ?? '', category: q.trim() ? '' : inside }))
    if (mine !== asked.current || !found) return
    if (take && found.length === 1) return add(found[0])
    setItems(found); setNone(!found.length)
  }
  const choose = (id: string) => { setCategory(id); setText(''); void show('', false, id) }
  // One more of it, or one more pack when a pack's barcode was scanned.
  const add = ({ weighed, ...item }: TillItem) => {
    const pack = item.pack ? item.packs.find(p => p.name === item.pack!.name) ?? null : null, searched = Boolean(text.trim())
    asked.current++; clearTimeout(timer.current); setText(''); setNone(false); setError(''); setPad(p => ({ ...p, text: '' })); if (matchMedia('(hover: hover)').matches) box.current?.focus()
    // A scanned serial number is that piece. Goods with numbers that were tapped ask which one it is.
    const code = item.serial, was = cart.lines.find(l => unit(l.item) === unit(item) && l.pack?.name === pack?.name && l.price === null), newKey = was?.key ?? crypto.randomUUID()
    if (code && cart.lines.some(l => unit(l.item) === unit(item) && l.codes?.includes(code))) return setError(t('serials.already', { code }))
    if (item.serials && !code) setEditing({ key: newKey, item, pack, price: null, codes: was?.codes, quantity: (was?.quantity ?? 0) + (weighed ?? step({ item, pack })) })
    setCart(c => { const same = c.lines.find(l => unit(l.item) === unit(item) && l.pack?.name === pack?.name && l.price === null), key = same?.key ?? newKey; return { ...c, at: key, lines: same ? c.lines.map(l => (l === same ? { ...l, ...(code ? { codes: [...l.codes ?? [], code], quantity: Math.max(l.quantity, (l.codes?.length ?? 0) + 1) } : { quantity: l.quantity + (weighed ?? step(l)) }) } : l)) : [...c.lines, { key, item, pack, quantity: weighed ?? step({ item, pack }), price: null, codes: code ? [code] : [] }] } })
    if (searched) void show('', false)
  }
  // Today's prices for what is in the sale: after a price changed, or for the customer's own list.
  const reprice = async (next: Cart) => {
    const put = (c: Cart) => setSales(all => all.map(x => (x.ref === c.ref ? c : x)))
    if (!next.lines.length) return put(next)
    const now: Pick<TillItem, 'productId' | 'variantId' | 'tax' | 'packs' | 'prices'>[] | null = await get(new URLSearchParams([['customer', next.customer?.id ?? ''], ...[...new Set(next.lines.map(l => unit(l.item)))].map(u => ['item', u])]))
    if (now) put({ ...next, lines: next.lines.flatMap(l => { const p = now.find(x => unit(x) === unit(l.item)); if (!p) return []; const with_ = { ...l, item: { ...l.item, tax: p.tax, packs: p.packs, prices: p.prices }, pack: l.pack && (p.packs.find(k => k.name === l.pack!.name && k.size === l.pack!.size) ?? null) }; return [{ ...with_, price: with_.price !== null && with_.price < listed(with_) ? with_.price : null }] }) })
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
    // Which pieces they are, before they are paid for.
    const open_ = cart.lines.find(l => l.item.serials && (l.codes?.length ?? 0) !== l.quantity)
    if (open_) { setPaying(null); setEditing(open_); return }
    setError(''); setMenu(false); let balance = null
    if (cart.customer) try { const res = await fetch(`/api/admin/till/customers?id=${cart.customer.id}`, { headers: shownCompany() }); if (res.ok) balance = await res.json() } catch { /* shown as unknown; the server looks again */ }
    setPaying({ paid: { CASH: due }, at: 'CASH', text: '', touched: false, change: 'BOTH', card: null, balance })
  }
  let plan: Settled | null = null, trouble = ''
  if (paying) try { plan = settle(due, paying.paid, { rate, step: rules.step, change: paying.change }) } catch { trouble = t('till.err.over') }
  const sell = async (e: React.FormEvent) => {
    e.preventDefault(); if (!paying || !plan || plan.left) return
    const byCard = paying.paid.GIFT_CARD ? paying.card : null, body = { clientRef: cart.ref, customerId: cart.customer?.id ?? null, salespersonId: seller || null, ...(cart.code ? { coupon: cart.code.code } : { discount: cart.off }), ...(byCard ? { giftCard: byCard.code } : {}), total: sums.total, rate, paid: paying.paid, change: paying.change, ...(cart.trade ? { exchange: { ...cart.trade, method: over && rate && paying.change === 'LBP' ? 'CASH_LBP' : 'CASH', rate } } : {}), reasonId: cart.reason ?? null, fees: chosen.map((f, i) => ({ id: f.id, amount: sums.fees[i].total, vatBps: taxOf(f.taxId).bps })), lines: cart.lines.map((l, i) => ({ vatBps: taxOf(l.item.tax).bps, productId: l.item.productId, variantId: l.item.variantId, measure: l.item.measure, pack: l.pack, quantity: l.quantity, unitPrice: l.price ?? listed(l), lowered: l.price !== null, promo: cuts[i], serials: l.codes })) }
    if (needsReason && !reasons.some(r => r.id === cart.reason)) return setError(t('reasons.err.choose'))
    if (down) return keep(body, plan)
    const res = await send('/api/admin/till/sales', 'POST', body)
    // Nobody knows whether it arrived. For cash it is kept and sent again: the same sale is never recorded twice.
    if (isDown(res.status)) { setDown(true); return whyNot() ? setError(res.status ? res.error ?? '' : t('error.network')) : keep(body, plan) }
    if (res.ok) { setPaying(null); setDone({ ...res.data, change: plan.change, card: byCard && { last4: byCard.last4, left: byCard.left - paying.paid.GIFT_CARD! } }); drop(); setShowSale(false); return router.refresh() }
    setError(res.error ?? '')
    if (res.code === 'CHANGED') { setPaying(null); setNow(new Date()); void reprice(cart).then(() => setError(res.error ?? '')); router.refresh() }
    if (res.code === 'NO_SHIFT') router.refresh()
  }
  const needsReason = reasons.length > 0 && (cart.code ? sums.given - sums.discount : sums.given) > 0
  // Why this sale can't be made without internet, if it can't.
  const whyNot = () => cart.trade ? t('exchange.offline') : cart.customer ? t('till.offline.who') : cart.code ? t('till.offline.code') : sums.given > 0 && sums.given * 100 > sums.list * rules.off ? t('till.offline.discount') : TENDERS.some(m => paying?.paid[m] && !LATE_METHODS.some(k => k === m)) ? t('till.offline.cash') : ''
  const keep = (body: Record<string, unknown>, plan: Settled) => {
    const why = whyNot(); if (why) return setError(why)
    const at = new Date(), number = lateNumber(cart.ref), named = cart.lines.map((l, i) => ({ name: l.item.size ? `${l.item.name} (${l.item.size})` : l.item.name, quantity: l.quantity, measure: l.item.measure, packName: l.pack?.name ?? null, packSize: l.pack?.size ?? null, unitPrice: l.price ?? listed(l), totalPrice: sums.lines[i].total, discount: sums.lines[i].discount, promoName: cuts[i]?.name, promoOff: cuts[i]?.cut, serials: l.codes, vatBps: taxed[i].vatBps, vatAmount: taxed[i].vatAmount, taxName: taxed[i].taxName })), extra = chosen.map((f, i) => { const x = taxed[cart.lines.length + i]; return { name: f.name, quantity: 1, measure: 'PIECE', packName: null, packSize: null, unitPrice: x.total, totalPrice: x.total, discount: 0, vatBps: x.vatBps, vatAmount: x.vatAmount, taxName: x.taxName } })
    const receipt = writeSlip({ t, locale }, { ...company, logoFile: null }, { number, at, facts: [[t('till.cashier'), cashier.name], [t('till.register'), shift.register]], lines: [...named, ...extra], discount: sums.discount, code: null, total: sums.total, vat: sums.vat, included: rules.included, rate, paid: plan.rows, note: t('till.kept.slip') })
    const sale: KeptSale = { ref: cart.ref, cashierId: cashier.id, shiftId: shift.id, madeAt: at.toISOString(), total: sums.total, lines: named.map(({ name, quantity }) => ({ name, quantity })), slip: receipt, body: { ...body, offline: { madeAt: at.toISOString(), shiftId: shift.id, vatBps: taxOf(VAT).bps, included: rules.included, step: rules.step } } }
    if (!kept.keep(sale)) return setError(t('till.offline.full'))
    setError(''); setPaying(null); setDone({ id: null, number, receipt, change: plan.change, card: null }); drop(); setShowSale(false)
  }
  // The code is looked at now and again when the sale is saved.
  const tryCode = async (raw: string) => {
    try {
      const res = await fetch(`/api/admin/till/codes?${new URLSearchParams({ code: cleanCode(raw), customer: cart.customer?.id ?? '' })}`, { headers: shownCompany() }), data = await res.json()
      if (!res.ok) return setError(data.error || t('error.generic'))
      setError(''); setCart(c => ({ ...c, off: null, code: data })); setOffer(null)
    } catch { setDown(true); setError(t('till.offline.cant')) }
  }
  const tryCard = async (raw: string) => {
    const code = cleanCard(raw)
    try {
      const res = await fetch('/api/admin/till/gift-cards', { headers: { ...shownCompany(), 'x-gift-card': code } }), data = await res.json()
      if (!res.ok) return setError(data.error || t('error.generic'))
      setScan(null); const p = paying!, rest = p.touched && plan?.left ? plan.left : due, n = Math.min(data.left, rest), paid: Paid = p.touched ? { ...p.paid, GIFT_CARD: n } : { GIFT_CARD: n }
      pay({ card: { code, ...data }, at: 'GIFT_CARD', text: '', touched: true, paid })
    } catch { setDown(true); setError(t('till.offline.cant')) }
  }
  // An exchange: the first receipt is found, what comes back is chosen, and its worth comes off this sale.
  const findTrade = async (number: string) => {
    setError('')
    try {
      const res = await fetch(`/api/admin/till/exchange?${new URLSearchParams({ number: number.trim() })}`, { headers: shownCompany() }), data = await res.json()
      if (!res.ok) return setError(data.error || t('error.generic'))
      setTrading({ number: data.number, sale: data, counts: {}, codes: {}, damaged: {} })
    } catch { setDown(true); setError(t('exchange.offline')) }
  }
  const openTrade = (number = '') => { setError(''); setTrading({ number, sale: null, counts: {}, codes: {}, damaged: {} }); if (number) void findTrade(number) }
  const traded = trading?.sale ? worthOf(trading.sale.lines, trading.counts, trading.sale.vatIncluded) : null
  const takeTrade = () => {
    const { sale, damaged, codes } = trading!
    setCart(c => ({ ...c, trade: { saleId: sale!.saleId, number: sale!.number, total: traded!.total, reason: t('exchange.reason'), lines: traded!.back.map(b => ({ id: b.id, quantity: b.quantity, goods: !damaged[b.id], serials: codes[b.id] })) } })); setTrading(null); box.current?.focus()
  }
  // From the first sale's own page.
  useEffect(() => { const number = new URLSearchParams(location.search).get('exchange'); if (ready && rules.exchange && number) { history.replaceState(null, '', location.pathname); openTrade(number) } }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveQuick = async (e: React.FormEvent) => {
    e.preventDefault(); const q = quick!, res = await send('/api/admin/till/items', 'POST', { ...q, reason: t('quick.reason'), customerId: cart.customer?.id ?? '' })
    if (!res.ok) return setError(res.error ?? '')
    setQuick(null); setText(''); setNone(false); if (res.data.item) add(res.data.item)
  }
  const pay = (next: Partial<Paying>) => { setError(''); setPaying(p => p && { ...p, ...next }) }
  const amountIn = (m: Tender, cents: number) => (m === 'CASH_LBP' ? poundsDue(cents, rate!, rules.step) : cents)
  // A way to pay takes all of it; once an amount was typed, what is still to pay.
  const payBy = (m: Tender) => { if (m === 'GIFT_CARD' && paying!.paid.GIFT_CARD == null) { setError(''); return setScan('') } const p = paying!; if (m === 'POINTS' && p.paid.POINTS == null) return pay({ at: m, text: '', touched: true, paid: { ...(p.touched ? p.paid : {}), POINTS: Math.min(p.balance!.points, p.touched && plan?.left ? plan.left : due) } }); if (p.touched && p.paid[m] != null) return pay({ at: m, text: '' }); const rest = p.touched && plan?.left; pay(rest ? { at: m, text: '', paid: { ...p.paid, [m]: amountIn(m, rest) } } : { at: m, text: '', touched: false, paid: { [m]: amountIn(m, due) } }) }
  const type = (k: Key) => { const p = paying!, text = pressKey(p.text, k, p.at === 'CASH_LBP' ? 0 : 2); pay({ text, touched: true, paid: { ...p.paid, [p.at]: p.at === 'CASH_LBP' ? Number(text || 0) : centsTyped(text) } }) }
  const hand = (n: number) => { const p = paying!; pay({ text: '', touched: true, paid: { ...p.paid, [p.at]: (p.touched ? p.paid[p.at] ?? 0 : 0) + n } }) }
  const unpay = (m: Tender) => { const paid = { ...paying!.paid }; delete paid[m]; pay({ paid, touched: true, text: '', at: TENDERS.find(x => paid[x] != null) ?? 'CASH' }) }

  const label = (i: TillItem) => <><bdi>{i.name}</bdi>{i.size && <> · <bdi>{i.size}</bdi></>}</>, name = (c: Cart) => (c.customer ? <bdi>{c.customer.name}</bdi> : t('till.saleN', { n: c.n })), colour = (id: string | null) => { const i = categories.findIndex(c => c.id === id); return i < 0 ? 'none' : String(i % 7) }
  const inSale = (i: TillItem) => cart.lines.filter(l => unit(l.item) === unit(i)).reduce((n, l) => n + l.quantity, 0)
  const ways = TENDERS.filter(m => (m !== 'CASH_LBP' || rate) && (m !== 'ACCOUNT' || cart.customer) && (m !== 'GIFT_CARD' || rules.giftCards) && (m !== 'POINTS' || (rules.points && (paying?.balance?.points ?? 0) >= rules.points)) && (!down || LATE_METHODS.some(k => k === m))), changeText = (c: { usd: number; lbp: number }) => [...(c.usd ? [money(c.usd)] : []), ...(c.lbp ? [lbpText(c.lbp)] : [])].join(' + ') || money(0)
  const bad = error && <p className="note note-bad" role="alert">{error}</p>, mode = (m: Mode, text: string) => <button type="button" key={m} className="fn" aria-pressed={pad.mode === m} onClick={() => setPad({ mode: m, text: '' })}>{text}</button>
  const lines = (small?: boolean) => <ul className="till-lines">{cart.lines.map((l, i) => { const at = sums.lines[i], chosen = !small && l.key === line?.key; return <li key={l.key} data-on={chosen ? '' : undefined}>
    <button type="button" className="till-line" disabled={small} aria-pressed={small ? undefined : chosen} onClick={() => { setCart(c => ({ ...c, at: l.key })); setPad({ mode: 'count', text: '' }) }}><strong>{label(l.item)}</strong><strong>{money(at.total + at.discount)}</strong><small>{l.pack ? <>{l.quantity / l.pack.size} <bdi>{l.pack.name}</bdi></> : qty(t, l.quantity, l.item.measure)}{' \u00d7 '}{money(l.price ?? listed(l))}{!l.pack && <> {per(t, l.item.measure)}</>}{l.price !== null && <> · {t('till.was', { price: money(listed(l)) })}</>}</small>{!!l.codes?.length && <small><bdi className="ltr">{l.codes.join(', ')}</bdi></small>}{cuts[i] && <small className="promo"><bdi>{cuts[i].name}</bdi>{' '}<span className="ltr">{money(-cuts[i].cut)}</span></small>}</button>
    {chosen && <div className="till-count"><button type="button" aria-label={`${t('till.less')}: ${l.item.name}`} onClick={() => { setPad({ ...pad, text: '' }); change(l.key, { quantity: Math.max(0, l.quantity - step(l)) }) }}>{'\u2212'}</button><button type="button" aria-label={`${t('till.more')}: ${l.item.name}`} onClick={() => { setPad({ ...pad, text: '' }); change(l.key, { quantity: l.quantity + step(l) }) }}>{'+'}</button><button type="button" className="text" aria-label={`${t('common.edit')}: ${l.item.name}`} onClick={() => setEditing(l)}>{t('common.edit')}</button></div>}</li> })}</ul>

  return <div className="till-app">
    <header className="till-bar">
      <Link href="/admin" className="till-home" aria-label={t('nav.home')}><img src="/brand/erpello-mark-color.svg" alt="" /></Link>
      <div className="till-tabs" role="group" aria-label={t('till.open.sales')}>{sales.map(c => <button key={c.ref || 'first'} type="button" aria-pressed={c.ref === cart.ref} disabled={Boolean(paying)} onClick={() => open(c)}>{name(c)}{c.ref === cart.ref ? due > 0 && <small>{money(due)}</small> : c.lines.length > 0 && <small>{t('till.heldItems', { n: c.lines.length })}</small>}</button>)}<button type="button" className="plus" aria-label={t('till.newSale')} disabled={!ready || Boolean(paying)} onClick={another}><Plus size={18} aria-hidden="true" /></button></div>
      <label className="till-find"><Search size={18} aria-hidden="true" /><input id="till-find" ref={box} type="search" dir="auto" autoComplete="off" autoFocus aria-label={t('stock.find')} value={text} placeholder={t('till.find')} disabled={Boolean(paying)} onChange={e => { const q = e.target.value; setText(q); clearTimeout(timer.current); timer.current = setTimeout(() => void show(q, false), 300) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void show(text, true) } }} /></label>
      <h1><i aria-hidden="true" />{shift.register}</h1>
      <div className="menu-pop" ref={more} onKeyDown={e => { if (e.key === 'Escape') setMenu(false) }}><button type="button" className="till-more" aria-expanded={menu} onClick={() => setMenu(m => !m)}><Menu size={20} aria-hidden="true" /><span>{t('nav.menu')}</span></button>
        {menu && <div><div className="who"><strong><bdi>{shift.location}</bdi></strong><Link href={`/admin/till/shifts/${shift.id}`} className="ltr">{shift.number}</Link><span className="muted">{rate ? t('till.rateNow', { rate: rate.toLocaleString('en-US') }) : canSetUp && <Link href="/admin/till/setup">{t('till.setRate')}</Link>}</span></div>
          <CashButton managers={managers} rate={rate} /><PaidButton rate={rate} />{rules.giftCards && <NewGiftCard sell picks rate={rate} company={company.name} />}<Link href="/admin/till/sales">{t('till.salesAndReturns')}</Link><button type="button" onClick={() => { setMenu(false); void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()) }}><Maximize size={18} aria-hidden="true" />{t('till.fullscreen')}</button><Link href={`/admin/till/shifts/${shift.id}`}>{t('till.close')}</Link></div>}</div>
    </header>
    <KeptNotes kept={kept} managers={managers} at={listAt} timeZone={company.timeZone} />

    {paying ? <form className="till-paying" onSubmit={sell}>
      <section><h2>{t('till.pick')}</h2><div className="till-ways">{ways.map(m => { const I = METHODS[m]; return <button key={m} type="button" aria-pressed={paying.at === m && paying.paid[m] != null} onClick={() => payBy(m)}><I size={24} aria-hidden="true" /><span>{t(`till.method.${m}`)}{m === 'ACCOUNT' && paying.balance && <small>{paying.balance.ahead ? t('receivables.ahead', { amount: money(paying.balance.ahead) }) : t('receivables.owes', { amount: money(paying.balance.owed) })}</small>}{m === 'POINTS' && <small>{t('points.has', { points: paying.balance!.points.toLocaleString('en-US'), amount: money(paying.balance!.points) })}</small>}{m === 'GIFT_CARD' && paying.card && paying.paid.GIFT_CARD != null && <small>{t('gifts.has', { last4: paying.card.last4, amount: money(paying.card.left) })}</small>}</span></button> })}</div></section>
      <section><p className="till-due"><span>{t('till.due')}</span><strong>{money(due)}</strong>{rate && due > 0 && <span className="ltr">{lbpText(poundsDue(due, rate, rules.step))}</span>}</p>
        <ul className="till-paid">{ways.filter(m => paying.paid[m] != null).map(m => { const I = METHODS[m], own = { id: `pay-${m}`, 'aria-label': t(`till.method.${m}`), onFocus: () => pay({ at: m, text: '' }) }; return <li key={m} data-on={m === paying.at ? '' : undefined}><I size={22} aria-hidden="true" /><span>{t(`till.method.${m}`)}</span>{m === 'CASH_LBP' ? <NumInput {...own} value={paying.paid[m]} onValue={n => pay({ touched: true, at: m, text: '', paid: { ...paying.paid, [m]: n ?? 0 } })} /> : <MoneyInput {...own} cents={paying.paid[m]} onCents={n => pay({ touched: true, at: m, text: '', paid: { ...paying.paid, [m]: n ?? 0 } })} />}<button type="button" aria-label={`${t('till.remove')}: ${t(`till.method.${m}`)}`} onClick={() => unpay(m)}><X size={18} aria-hidden="true" /></button></li> })}</ul>
        <p role="status" className="till-left" data-state={trouble || plan?.left ? 'left' : plan?.change ? 'change' : 'exact'}>{trouble || (plan?.left ? t('till.left', { amount: money(plan.left) }) : plan?.change ? <><span>{t('till.change')}</span><strong>{changeText(plan.change)}</strong></> : over ? <><span>{t('exchange.giveBack')}</span><strong>{changeText(rate && paying.change === 'LBP' ? { usd: 0, lbp: poundsOut(over, rate, rules.step) } : { usd: over, lbp: 0 })}</strong></> : t('till.exact'))}</p>
        {over > 0 && rate && <div className="field till-changein"><label htmlFor="pay-back">{t('till.changeIn')}</label><select id="pay-back" value={paying.change === 'LBP' ? 'LBP' : 'USD'} onChange={e => pay({ change: e.target.value as Change })}>{(['USD', 'LBP'] as const).map(c => <option key={c} value={c}>{t(`till.changeIn.${c}`)}</option>)}</select></div>}
        {plan?.change && rate && <div className="field till-changein"><label htmlFor="pay-change">{t('till.changeIn')}</label><select id="pay-change" value={paying.change} onChange={e => pay({ change: e.target.value as Change })}>{CHANGE.map(c => <option key={c} value={c}>{t(`till.changeIn.${c}`)}</option>)}</select></div>}
        {needsReason && <div className="field"><label htmlFor="pay-reason">{t('reasons.one')}</label><select id="pay-reason" required value={reasons.some(r => r.id === cart.reason) ? cart.reason : ''} onChange={e => { setError(''); setCart(c => ({ ...c, reason: e.target.value })) }}><option value="">{t('common.choose')}</option>{reasons.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
        {bad}<Keys onKey={type} dot={paying.at !== 'CASH_LBP'} side={isCash(paying.at) ? NOTES[paying.at].map(n => <button type="button" key={n} className="note-key" onClick={() => hand(n)}>{`+${paying.at === 'CASH' ? `$${n / 100}` : n.toLocaleString('en-US')}`}</button>) : []} /></section>
      <section className="till-review"><h2>{name(cart)}</h2>{lines(true)}{chosen.length > 0 && <dl className="till-fees">{chosen.map((f, i) => <div key={f.id}><dt><bdi>{f.name}</bdi></dt><dd>{money(sums.fees[i].total)}</dd></div>)}</dl>}{cart.trade && <dl className="till-fees"><div><dt>{t('exchange.line', { number: cart.trade.number })}</dt><dd>{money(-cart.trade.total)}</dd></div></dl>}<div><button type="button" className="btn" onClick={() => { setPaying(null); setError('') }}>{t('till.back')}</button><button className="btn btn-main" disabled={busy || !plan || plan.left > 0}>{t('till.finish')}</button></div></section>
    </form>

    : <div className="till" data-sale={showSale ? '' : undefined}>
      {categories.length > 0 && <nav className="till-cats" aria-label={t('page.categories')}><button type="button" className="all" aria-pressed={!category} onClick={() => choose('')}><ShoppingBasket size={22} aria-hidden="true" />{t('till.all')}</button>{categories.map(c => <button key={c.id} type="button" data-colour={colour(c.id)} aria-pressed={category === c.id} onClick={() => choose(c.id)}><bdi>{c.name}</bdi></button>)}</nav>}
      <section className="till-shelf">{!paying && bad}{none ? <div role="status" className="stack"><p>{t('stock.find.none')}</p>{rules.quick && !down && /^[A-Za-z0-9-]{6,40}$/.test(text.trim()) && /\d{4}/.test(text) && <><p>{t('quick.unknown', { code: text.trim() })}</p><button type="button" className="btn" onClick={() => { setError(''); setQuick({ barcode: text.trim(), name: '', price: null, quantity: 1 }) }}>{t('quick.add')}</button></>}</div> : <ul className="till-items" aria-label={t('till.items')}>{items.map(i => { const count = inSale(i); return <li key={unit(i) + (i.pack?.name ?? '')}><button type="button" data-on={count ? '' : undefined} data-out={i.tracked && i.free <= 0 ? '' : undefined} onClick={() => add(i)}><span className="pic" data-colour={colour(i.category)} aria-hidden="true"><Photo key={String(down)} file={i.photo} letters={[...i.name.trim()].slice(0, 2).join('')} /></span>{count > 0 && <b className="ltr">{qty(t, count, i.measure)}</b>}<strong>{label(i)}{i.pack && <> · <bdi>{i.pack.name}</bdi></>}</strong><span className="foot"><strong>{money(i.prices.find(p => p.size === (i.pack ? i.packs.find(k => k.name === i.pack!.name)?.size : null))?.price ?? 0)}</strong>{i.tracked && <small>{i.free > 0 ? t('till.stock', { n: qty(t, i.free, i.measure) }) : t('till.stock.none')}</small>}</span></button></li> })}</ul>}</section>
      <section className="till-cart" aria-label={t('till.sale')}>
        <div className="till-who"><span aria-hidden="true"><UserRound size={20} /></span><div>{cart.customer ? <><strong><bdi>{cart.customer.name}</bdi></strong><small>{cart.customer.owed > 0 ? t('receivables.owes', { amount: money(cart.customer.owed) }) : <span className="ltr">{cart.customer.code}</span>}</small></> : <strong>{t('till.walkIn')}</strong>}</div><button type="button" className="btn btn-small" onClick={() => setWho(true)}>{t(cart.customer ? 'till.changeCustomer' : 'till.addCustomer')}</button></div>
        {people.length > 0 && <div className="till-seller"><label htmlFor="till-seller">{t('people.one')}</label><SellerSelect id="till-seller" people={people} value={seller} onPick={seller => setCart(c => ({ ...c, seller }))} /></div>}
        {cart.lines.length ? lines() : <div className="till-empty"><ShoppingBasket size={36} aria-hidden="true" /><p>{t('till.empty')}</p></div>}
        <dl className="totals">{cart.lines.length > 0 && (sums.discount > 0 || chosen.length > 0 || (sums.vat > 0 && !rules.included)) && <div><dt>{t('till.subtotal')}</dt><dd>{money(sums.subtotal)}</dd></div>}{sums.discount > 0 && <div><dt>{cart.code ? t('coupons.inSale', { code: cart.code.code }) : t('till.discount')}</dt><dd>{money(-sums.discount)}</dd></div>}{cart.code && !sums.discount && sums.subtotal > 0 && <div><dt>{t('coupons.needs', { code: cart.code.code, amount: money(cart.code.off?.min ?? 0) })}</dt><dd>{money(0)}</dd></div>}{cart.lines.length > 0 && chosen.map((f, i) => <div key={f.id}><dt><bdi>{f.name}</bdi></dt><dd>{money(sums.fees[i].total)}</dd></div>)}{cart.lines.length > 0 && sums.vat > 0 && taxParts(taxed, rules.included).filter(p => p.vat).map(p => <div key={`${p.bps}${p.name}`}><dt>{rules.included ? p.name ? t('till.taxInside', { tax: p.name }) : t('till.vatInside', { percent: p.bps / 100 }) : printedLabel(t, p)}</dt><dd>{money(p.vat)}</dd></div>)}{cart.trade && <div className="trade"><dt>{t('exchange.line', { number: cart.trade.number })} <button type="button" aria-label={t('exchange.remove')} onClick={() => setCart(c => ({ ...c, trade: null }))}><X size={16} aria-hidden="true" /></button></dt><dd>{money(-cart.trade.total)}</dd></div>}{over > 0 && <div><dt>{t('exchange.giveBack')}</dt><dd>{money(over)}</dd></div>}{rate && due > 0 && <div><dt>{t('invoices.inPounds')}</dt><dd className="ltr">{lbpText(poundsDue(due, rate, rules.step))}</dd></div>}</dl>
        <div className="till-acts"><button type="button" disabled={!cart.lines.length} onClick={() => { setError(''); setOffer({ percent: cart.off?.percent ?? null, amount: cart.off?.amount ?? null, code: cart.code?.code ?? '' }) }}>{t('till.discount')}</button>{fees.length > 0 && <button type="button" disabled={!cart.lines.length} onClick={() => setFeeing(true)}>{t('fees.short')}</button>}<Link href="/admin/till/sales"><ReceiptText size={16} aria-hidden="true" />{t('till.return')}</Link>{rules.exchange && <button type="button" disabled={down} onClick={() => openTrade()}><Repeat2 size={16} aria-hidden="true" />{t('till.exchange')}</button>}<button type="button" disabled={!cart.lines.length} onClick={another}>{t('till.hold')}</button><button type="button" disabled={!cart.lines.length && !cart.customer && !cart.trade && sales.length < 2} onClick={drop}>{t('till.clear')}</button></div>
        <Keys onKey={press} dot={pad.mode !== 'count' || Boolean(line && !line.pack && scaleOf(line.item.measure) > 1)} side={[mode('count', t('stock.quantity')), mode('off', t('invoices.off')), mode('price', t('bills.price')), <button type="button" key="x" className="fn" disabled={!line} onClick={() => line && change(line.key, { quantity: 0 })}>{t('till.remove')}</button>]} />
        <button type="button" className="till-pay" disabled={!ready || !(due || over || (cart.trade && cart.lines.length))} aria-label={t('till.pay')} onClick={() => void checkout()}><span>{t('till.pay')}</span><span>{money(due)}</span></button></section>
      <button type="button" className="till-switch" onClick={() => setShowSale(s => !s)}>{showSale ? t('till.items') : <><span>{t('till.seeSale')}</span><span>{money(due)}</span></>}</button>
    </div>}

    {who && <Dialog title={t('invoices.customer')} onClose={() => setWho(false)}><CustomerPicker chosen={cart.customer} url="/api/admin/till/customers" onPick={c => { setCustomer(c); if (c) setWho(false) }} /><div className="row"><button type="button" className="btn" onClick={() => setWho(false)}>{t('common.close')}</button></div></Dialog>}
    {editing && <Dialog title={editing.item.name} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); change(editing.key, editing); setEditing(null) }}>
      <div className="grid2">{editing.item.packs.length > 0 && <div className="field"><label htmlFor="line-pack">{t('till.soldBy')}</label><select id="line-pack" value={editing.pack?.name ?? ''} onChange={e => { const pack = editing.item.packs.find(p => p.name === e.target.value) ?? null; setEditing({ ...editing, pack, quantity: step({ item: editing.item, pack }), price: null }) }}><option value="">{t('packs.piece')}</option>{editing.item.packs.map(p => <option key={p.name} value={p.name}>{t('packs.of', { name: p.name, size: qty(t, p.size, editing.item.measure) })}</option>)}</select></div>}
        <div className="field"><label htmlFor="line-count">{t('stock.quantity')}</label>{editing.pack ? <NumInput id="line-count" value={editing.quantity / editing.pack.size} empty={0} onValue={n => setEditing({ ...editing, quantity: (n ?? 0) * editing.pack!.size })} /> : <QtyInput id="line-count" measure={editing.item.measure} value={editing.quantity} empty={0} onValue={n => setEditing({ ...editing, quantity: n ?? 0 })} />}</div>
        <div className="field"><label htmlFor="line-price">{t('bills.price')}</label><MoneyInput id="line-price" cents={editing.price ?? listed(editing)} onCents={n => setEditing({ ...editing, price: n === null || n >= listed(editing) ? null : n })} /><small>{t('till.price.hint', { price: money(listed(editing)) })}</small></div></div>
      {editing.item.serials && <Serials name={editing.item.name} need={editing.quantity} shelf={{ productId: editing.item.productId, variantId: editing.item.variantId, locationId: shift.locationId }} value={editing.codes ?? []} onChange={codes => setEditing({ ...editing, codes })} />}
      <div className="row"><button className="btn btn-main">{t('common.save')}</button><button type="button" className="btn btn-danger" onClick={() => { change(editing.key, { quantity: 0 }); setEditing(null) }}>{t('till.remove')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {offer && <Dialog title={t('till.discount')} onClose={() => setOffer(null)}><form className="stack" onSubmit={e => { e.preventDefault(); if (offer.code.trim()) return void tryCode(offer.code); setCart(c => ({ ...c, code: null, off: offer.percent ? { percent: Math.min(100, offer.percent) } : offer.amount ? { amount: offer.amount } : null })); setOffer(null) }}>
      <div className="grid2"><div className="field"><label htmlFor="off-percent">{t('invoices.off')}</label><NumInput id="off-percent" decimals value={offer.percent} onValue={percent => setOffer({ percent, amount: null, code: '' })} /></div><div className="field"><label htmlFor="off-amount">{t('till.offAmount')}</label><MoneyInput id="off-amount" cents={offer.amount} onCents={amount => setOffer({ percent: null, amount, code: '' })} /></div>
        {rules.codes && <div className="field"><label htmlFor="off-code">{t('coupons.use')}</label><input id="off-code" dir="ltr" autoComplete="off" disabled={down} maxLength={30} value={offer.code} onChange={e => setOffer({ percent: null, amount: null, code: e.target.value })} />{down && <small>{t('till.offline.code')}</small>}</div>}</div>{bad}
      <div className="row"><button className="btn btn-main">{t('common.save')}</button><button type="button" className="btn" onClick={() => { setError(''); setOffer(null) }}>{t('common.cancel')}</button></div></form></Dialog>}
    {feeing && <Dialog title={t('page.fees')} onClose={() => setFeeing(false)}><div className="stack">{fees.map(f => { const on = chosen.includes(f); return <label className="tick" key={f.id}><input type="checkbox" checked={on} onChange={() => setCart(c => ({ ...c, fees: on ? chosen.filter(x => x !== f).map(x => x.id) : [...chosen.map(x => x.id), f.id] }))} /><span><bdi>{f.name}</bdi><small>{f.amount ? money(f.amount) : t('fees.ofSale', { percent: f.bps! / 100 })}</small></span></label> })}<div className="row"><button type="button" className="btn btn-main" onClick={() => setFeeing(false)}>{t('common.close')}</button></div></div></Dialog>}
    {scan !== null && <Dialog title={t('till.method.GIFT_CARD')} onClose={() => { setError(''); setScan(null) }}><form className="stack" onSubmit={e => { e.preventDefault(); void tryCard(scan) }}><div className="field"><label htmlFor="gift-scan">{t('gifts.code')}</label><input id="gift-scan" dir="ltr" autoComplete="off" autoFocus required maxLength={60} value={scan} onChange={e => setScan(e.target.value)} /></div>{bad}
      <div className="row"><button className="btn btn-main">{t('gifts.check')}</button><button type="button" className="btn" onClick={() => { setError(''); setScan(null) }}>{t('common.cancel')}</button></div></form></Dialog>}
    {done && <Dialog title={done.id ? t('till.done', { number: done.number }) : t('till.kept')} onClose={() => setDone(null)}>{done.change && <p className="till-left" data-state="change"><span>{t('till.change')}</span><strong>{changeText(done.change)}</strong></p>}{!done.id && <p><strong className="ltr">{done.number}</strong> {t('till.kept.hint')}</p>}{done.card && <p>{t('gifts.has', { last4: done.card.last4, amount: money(done.card.left) })}</p>}{!!done.points && <p>{t('points.now', { points: done.points.toLocaleString('en-US'), amount: money(done.points) })}</p>}
      <div className="till-after"><button type="button" className="btn btn-main" autoFocus onClick={() => { setDone(null); setTimeout(() => box.current?.focus()) }}>{t('till.next')}</button><PrintSheet label={t('till.print')}><Receipt slip={done.receipt} /></PrintSheet>{rules.gifts && <PrintSheet label={t('gift.print')}><Receipt slip={done.receipt} gift /></PrintSheet>}{done.id && <Link className="btn" href={`/admin/till/sales/${done.id}`}>{t('till.see')}</Link>}</div></Dialog>}
    {trading && <Dialog title={t('exchange.title')} onClose={() => { setError(''); setTrading(null) }}><form className="stack" onSubmit={e => { e.preventDefault(); if (trading.sale) takeTrade(); else void findTrade(trading.number) }}>
      {trading.sale ? <><p><strong className="ltr">{trading.sale.number}</strong> {t('exchange.hint')}</p><BackLines lines={trading.sale.lines} value={trading} onChange={next => setTrading({ ...trading, ...next })} />{bad}
        <div className="row"><button className="btn btn-main" disabled={!traded?.total}>{t('exchange.use', { total: money(traded?.total ?? 0) })}</button><button type="button" className="btn" onClick={() => setTrading(null)}>{t('common.cancel')}</button></div></>
        : <><div className="field"><label htmlFor="trade-number">{t('exchange.number')}</label><input id="trade-number" dir="ltr" autoComplete="off" autoFocus required maxLength={40} placeholder="S-00001" value={trading.number} onChange={e => setTrading({ ...trading, number: e.target.value })} /></div>{bad}
          <div className="row"><button className="btn btn-main">{t('exchange.find')}</button><button type="button" className="btn" onClick={() => { setError(''); setTrading(null) }}>{t('common.cancel')}</button></div></>}</form></Dialog>}
    {quick && <Dialog title={t('quick.title')} onClose={() => { setError(''); setQuick(null) }}><form className="stack" onSubmit={saveQuick}><p><span className="ltr">{quick.barcode}</span></p>
      <div className="field"><label htmlFor="quick-name">{t('common.name')}</label><input id="quick-name" dir="auto" autoComplete="off" autoFocus required maxLength={200} value={quick.name} onChange={e => setQuick({ ...quick, name: e.target.value })} /></div>
      <div className="grid2"><div className="field"><label htmlFor="quick-price">{t('quick.price')}</label><MoneyInput id="quick-price" required cents={quick.price} onCents={price => setQuick({ ...quick, price })} /></div><div className="field"><label htmlFor="quick-count">{t('quick.count')}</label><NumInput id="quick-count" required value={quick.quantity} onValue={quantity => setQuick({ ...quick, quantity })} /></div></div><p className="muted">{t('quick.hint')}</p>{bad}
      <div className="row"><button className="btn btn-main" disabled={busy || !quick.price || !quick.quantity}>{t('quick.save')}</button><button type="button" className="btn" onClick={() => { setError(''); setQuick(null) }}>{t('common.cancel')}</button></div></form></Dialog>}
    {approval}
  </div>
}
