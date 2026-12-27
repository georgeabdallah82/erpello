'use client'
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
import { CHANGE, TENDERS, poundsDue, priceSale, settle, type Change, type Off, type Paid, type Settled } from '@/lib/till'
import type { Slip, TillItem } from '@/lib/till-server'
import { CashButton, PaidButton } from './drawer'

type Line = { key: string; item: TillItem; pack: Pack | null; quantity: number; price: number | null }
type Cart = { ref: string; lines: Line[]; customer: FoundCustomer | null; off: Off }
type Done = { id: string; number: string; receipt: Slip; change: Settled['change'] }
const fresh = (): Cart => ({ ref: crypto.randomUUID(), lines: [], customer: null, off: null })
const unit = (i: { productId: string; variantId: string | null }) => `${i.productId}:${i.variantId ?? ''}`
const listed = (l: Line) => l.item.prices.find(p => p.size === (l.pack?.size ?? null))?.price ?? 0
const step = (l: { item: TillItem; pack: Pack | null }) => l.pack?.size ?? scaleOf(l.item.measure)
// The sale in progress and the ones put aside live in this browser, for this shift, so closing the tab loses nothing.
const read = (key: string): { now: Cart; held: Cart[] } | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null } }

export function Till({ shift, rate, rules, managers, start, canSetUp }: { shift: { id: string; number: string; register: string; location: string }; rate: number | null; rules: { step: number; vatBps: number; included: boolean }; managers: Manager[]; start: TillItem[]; canSetUp: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), money = (n: number) => formatMoney(n, locale), store = `erpello-till-${shift.id}`
  const [cart, setCart] = useState<Cart>({ ref: '', lines: [], customer: null, off: null }), [held, setHeld] = useState<Cart[]>([]), [ready, setReady] = useState(false), [text, setText] = useState(''), [items, setItems] = useState(start), [none, setNone] = useState(false), [error, setError] = useState('')
  const [editing, setEditing] = useState<Line | null>(null), [offer, setOffer] = useState<{ percent: number | null; amount: number | null } | null>(null), [who, setWho] = useState(false), [paying, setPaying] = useState<{ paid: Paid; change: Change; balance: { owed: number; ahead: number } | null } | null>(null), [done, setDone] = useState<Done | null>(null)
  const box = useRef<HTMLInputElement>(null), asked = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => { const was = read(store); for (const k of Object.keys(localStorage)) if (k.startsWith('erpello-till-') && k !== store) localStorage.removeItem(k); setCart(was?.now?.ref ? was.now : fresh()); setHeld(was?.held ?? []); setReady(true); return () => clearTimeout(timer.current) }, [store])
  useEffect(() => { if (ready) localStorage.setItem(store, JSON.stringify({ now: cart, held })) }, [ready, store, cart, held])

  const sums = useMemo(() => priceSale(cart.lines.map(l => ({ quantity: l.quantity, unitPrice: l.price ?? listed(l), listPrice: listed(l), pack: l.pack, measure: l.item.measure, vatBps: l.item.taxable ? rules.vatBps : 0 })), cart.off, rules.included), [cart, rules])
  const get = async (query: URLSearchParams) => {
    try { const res = await fetch(`/api/admin/till/items?${query}`, { headers: shownCompany() }), data = await res.json(); if (res.ok) return data.items; if (data.code === 'NO_SHIFT') router.refresh(); setError(data.error || t('error.generic')) } catch { setError(t('error.network')) }
    return null
  }
  // One more of it, or one more pack when a pack's barcode was scanned.
  const add = (item: TillItem) => {
    const pack = item.pack ? item.packs.find(p => p.name === item.pack!.name) ?? null : null
    asked.current++; clearTimeout(timer.current); setText(''); setItems(start); setNone(false); setError(''); box.current?.focus()
    setCart(c => { const same = c.lines.find(l => unit(l.item) === unit(item) && l.pack?.name === pack?.name && l.price === null); return { ...c, lines: same ? c.lines.map(l => (l === same ? { ...l, quantity: l.quantity + step(l) } : l)) : [...c.lines, { key: crypto.randomUUID(), item, pack, quantity: step({ item, pack }), price: null }] } })
  }
  const find = async (q: string, take: boolean) => {
    clearTimeout(timer.current); const mine = ++asked.current; setError('')
    if (!q.trim()) { setItems(start); return setNone(false) }
    const found: TillItem[] | null = await get(new URLSearchParams({ q, customer: cart.customer?.id ?? '' }))
    if (mine !== asked.current || !found) return
    if (take && found.length === 1) return add(found[0])
    setItems(found); setNone(!found.length)
  }
  // Today's prices for what is in the sale: after a price changed, or for the customer's own list.
  const reprice = async (next: Cart) => {
    if (!next.lines.length) return setCart(next)
    const fresh: Pick<TillItem, 'productId' | 'variantId' | 'taxable' | 'packs' | 'prices'>[] | null = await get(new URLSearchParams([['customer', next.customer?.id ?? ''], ...[...new Set(next.lines.map(l => unit(l.item)))].map(u => ['item', u])]))
    if (fresh) setCart({ ...next, lines: next.lines.flatMap(l => { const p = fresh.find(x => unit(x) === unit(l.item)); if (!p) return []; const now = { ...l, item: { ...l.item, taxable: p.taxable, packs: p.packs, prices: p.prices }, pack: l.pack && (p.packs.find(k => k.name === l.pack!.name && k.size === l.pack!.size) ?? null) }; return [{ ...now, price: now.price !== null && now.price < listed(now) ? now.price : null }] }) })
  }
  const change = (key: string, next: Partial<Line>) => setCart(c => ({ ...c, lines: c.lines.flatMap(l => { const now = l.key === key ? { ...l, ...next } : l; return now.quantity > 0 ? [now] : [] }) }))
  const hold = () => { setHeld([...held, cart]); setCart(fresh()) }
  const resume = (c: Cart) => { setHeld([...held.filter(x => x.ref !== c.ref), ...(cart.lines.length ? [cart] : [])]); void reprice(c) }
  const checkout = async () => {
    setError(''); let balance = null
    if (cart.customer) try { const res = await fetch(`/api/admin/till/customers?id=${cart.customer.id}`, { headers: shownCompany() }); if (res.ok) balance = await res.json() } catch { /* shown as unknown; the server looks again */ }
    setPaying({ paid: { CASH: sums.total }, change: 'BOTH', balance })
  }
  let plan: Settled | null = null, trouble = ''
  if (paying) try { plan = settle(sums.total, paying.paid, { rate, step: rules.step, change: paying.change }) } catch { trouble = t('till.err.over') }
  const sell = async (e: React.FormEvent) => {
    e.preventDefault(); if (!paying || !plan || plan.left) return
    const res = await send('/api/admin/till/sales', 'POST', { clientRef: cart.ref, customerId: cart.customer?.id ?? null, discount: cart.off, total: sums.total, rate, paid: paying.paid, change: paying.change, lines: cart.lines.map(l => ({ productId: l.item.productId, variantId: l.item.variantId, measure: l.item.measure, pack: l.pack, quantity: l.quantity, unitPrice: l.price ?? listed(l), lowered: l.price !== null })) })
    if (res.ok) { setPaying(null); setDone({ ...res.data, change: plan.change }); setCart(fresh()); return router.refresh() }
    setError(res.error ?? '')
    if (res.code === 'CHANGED') { setPaying(null); void reprice(cart).then(() => setError(res.error ?? '')); router.refresh() }
    if (res.code === 'NO_SHIFT') router.refresh()
  }
  const pay = (paid: Paid) => { setError(''); setPaying(p => p && { ...p, paid }) }, label = (i: TillItem) => <><bdi>{i.name}</bdi>{i.size && <> · <bdi>{i.size}</bdi></>}</>
  const bad = error && <p className="note note-bad" role="alert">{error}</p>
  return <><div className="page-head"><div><h1>{shift.register}</h1><p><bdi>{shift.location}</bdi> · <Link href={`/admin/till/shifts/${shift.id}`} className="ltr">{shift.number}</Link>{rate ? <> · {t('till.rateNow', { rate: rate.toLocaleString('en-US') })}</> : canSetUp && <> · <Link href="/admin/till/setup">{t('till.setRate')}</Link></>}</p></div>
      <div className="row"><CashButton managers={managers} rate={rate} /><PaidButton rate={rate} /><Link className="btn" href={`/admin/till/shifts/${shift.id}`}>{t('till.close')}</Link></div></div>
    <div className="till"><section className="stack"><div className="field"><label htmlFor="till-find">{t('stock.find')}</label><input id="till-find" ref={box} type="search" dir="auto" autoComplete="off" autoFocus value={text} placeholder={t('stock.find.hint')} onChange={e => { const q = e.target.value; setText(q); clearTimeout(timer.current); timer.current = setTimeout(() => void find(q, false), 300) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void find(text, true) } }} /></div>
        {!paying && bad}{none ? <p role="status">{t('stock.find.none')}</p> : <ul className="till-items" aria-label={t('till.items')}>{items.map(i => <li key={unit(i) + (i.pack?.name ?? '')}><button type="button" onClick={() => add(i)}><strong>{label(i)}{i.pack && <> · <bdi>{i.pack.name}</bdi></>}</strong><span>{money(i.prices.find(p => p.size === (i.pack ? i.packs.find(k => k.name === i.pack!.name)?.size : null))?.price ?? 0)}<small className="muted">{qty(t, i.free, i.measure)}</small></span></button></li>)}</ul>}</section>
      <section className="card till-cart"><div className="row spread"><h2>{t('till.sale')}</h2><button type="button" className="btn btn-small" onClick={() => setWho(true)}>{cart.customer ? <bdi>{cart.customer.name}</bdi> : t('till.addCustomer')}</button></div>
        {cart.lines.length ? <ul>{cart.lines.map(l => { const at = sums.lines[cart.lines.indexOf(l)], name = l.item.name; return <li key={l.key}><button type="button" className="till-line" aria-label={`${t('common.edit')}: ${name}`} onClick={() => setEditing(l)}><span>{label(l.item)}</span><span>{money(at.total + at.discount)}</span><small className="muted">{money(l.price ?? listed(l))}{l.pack ? <bdi>{` / ${l.pack.name}`}</bdi> : <> {per(t, l.item.measure)}</>}{l.price !== null && <> · {t('till.was', { price: money(listed(l)) })}</>}</small></button>
          <div className="till-count"><button type="button" className="btn btn-small" aria-label={`${t('till.less')}: ${name}`} onClick={() => change(l.key, { quantity: Math.max(0, l.quantity - step(l)) })}>{'\u2212'}</button><span aria-label={`${t('stock.quantity')}: ${name}`}>{l.pack ? l.quantity / l.pack.size : qty(t, l.quantity, l.item.measure)}</span><button type="button" className="btn btn-small" aria-label={`${t('till.more')}: ${name}`} onClick={() => change(l.key, { quantity: l.quantity + step(l) })}>{'+'}</button></div></li> })}</ul> : <p className="muted">{t('till.empty')}</p>}
        <dl className="totals">{(sums.discount > 0 || (sums.vat > 0 && !rules.included)) && <div><dt>{t('till.subtotal')}</dt><dd>{money(sums.subtotal)}</dd></div>}{sums.discount > 0 && <div><dt>{t('till.discount')}</dt><dd>{money(-sums.discount)}</dd></div>}{sums.vat > 0 && <div><dt>{t(rules.included ? 'till.vatInside' : 'invoices.vat', { percent: rules.vatBps / 100 })}</dt><dd>{money(sums.vat)}</dd></div>}{rate && <div><dt>{t('invoices.inPounds')}</dt><dd className="ltr">{lbpText(poundsDue(sums.total, rate, rules.step))}</dd></div>}<div><dt>{t('purchases.total')}</dt><dd>{money(sums.total)}</dd></div></dl>
        <button type="button" className="btn btn-main till-pay" disabled={!ready || !sums.total} onClick={() => void checkout()}>{t('till.pay')}</button>
        <div className="row"><button type="button" className="btn btn-small" disabled={!cart.lines.length} onClick={() => setOffer({ percent: cart.off?.percent ?? null, amount: cart.off?.amount ?? null })}>{t('till.discount')}</button><button type="button" className="btn btn-small" disabled={!cart.lines.length} onClick={hold}>{t('till.hold')}</button><button type="button" className="btn btn-small" disabled={!cart.lines.length} onClick={() => setCart(fresh())}>{t('till.clear')}</button></div>
        {held.length > 0 && <div className="stack"><h3>{t('till.held')}</h3><div className="row">{held.map(c => <button key={c.ref} type="button" className="btn btn-small" onClick={() => resume(c)}>{c.customer ? <bdi>{c.customer.name}</bdi> : t('till.heldItems', { n: c.lines.length })}</button>)}</div></div>}</section></div>

    {who && <Dialog title={t('invoices.customer')} onClose={() => setWho(false)}><CustomerPicker chosen={cart.customer} url="/api/admin/till/customers" onPick={c => { void reprice({ ...cart, customer: c }); if (c) setWho(false) }} /><div className="row"><button type="button" className="btn" onClick={() => setWho(false)}>{t('common.close')}</button></div></Dialog>}
    {editing && <Dialog title={editing.item.name} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); change(editing.key, editing); setEditing(null) }}>
      <div className="grid2">{editing.item.packs.length > 0 && <div className="field"><label htmlFor="line-pack">{t('till.soldBy')}</label><select id="line-pack" value={editing.pack?.name ?? ''} onChange={e => { const pack = editing.item.packs.find(p => p.name === e.target.value) ?? null; setEditing({ ...editing, pack, quantity: step({ item: editing.item, pack }), price: null }) }}><option value="">{t('packs.piece')}</option>{editing.item.packs.map(p => <option key={p.name} value={p.name}>{t('packs.of', { name: p.name, size: qty(t, p.size, editing.item.measure) })}</option>)}</select></div>}
        <div className="field"><label htmlFor="line-count">{t('stock.quantity')}</label>{editing.pack ? <NumInput id="line-count" value={editing.quantity / editing.pack.size} empty={0} onValue={n => setEditing({ ...editing, quantity: (n ?? 0) * editing.pack!.size })} /> : <QtyInput id="line-count" measure={editing.item.measure} value={editing.quantity} empty={0} onValue={n => setEditing({ ...editing, quantity: n ?? 0 })} />}</div>
        <div className="field"><label htmlFor="line-price">{t('bills.price')}</label><MoneyInput id="line-price" cents={editing.price ?? listed(editing)} onCents={n => setEditing({ ...editing, price: n === null || n >= listed(editing) ? null : n })} /><small>{t('till.price.hint', { price: money(listed(editing)) })}</small></div></div>
      <div className="row"><button className="btn btn-main">{t('common.save')}</button><button type="button" className="btn btn-danger" onClick={() => { change(editing.key, { quantity: 0 }); setEditing(null) }}>{t('till.remove')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {offer && <Dialog title={t('till.discount')} onClose={() => setOffer(null)}><form className="stack" onSubmit={e => { e.preventDefault(); setCart(c => ({ ...c, off: offer.percent ? { percent: Math.min(100, offer.percent) } : offer.amount ? { amount: offer.amount } : null })); setOffer(null) }}>
      <div className="grid2"><div className="field"><label htmlFor="off-percent">{t('invoices.off')}</label><NumInput id="off-percent" decimals value={offer.percent} onValue={percent => setOffer({ percent, amount: null })} /></div><div className="field"><label htmlFor="off-amount">{t('till.offAmount')}</label><MoneyInput id="off-amount" cents={offer.amount} onCents={amount => setOffer({ percent: null, amount })} /></div></div>
      <div className="row"><button className="btn btn-main">{t('common.save')}</button><button type="button" className="btn" onClick={() => setOffer(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {paying && <Dialog title={t('till.toPay', { amount: money(sums.total) })} onClose={() => { setPaying(null); setError('') }}><form className="stack" onSubmit={sell}>{rate && <p className="ltr">{lbpText(poundsDue(sums.total, rate, rules.step))}</p>}
      <div className="row">{TENDERS.filter(m => (m !== 'CASH_LBP' || rate) && (m !== 'ACCOUNT' || cart.customer)).map(m => <button key={m} type="button" className="btn btn-small" onClick={() => pay({ [m]: m === 'CASH_LBP' ? poundsDue(sums.total, rate!, rules.step) : sums.total })}>{t(`till.method.${m}`)}</button>)}</div>
      <div className="grid2">{TENDERS.filter(m => (m !== 'CASH_LBP' || rate) && (m !== 'ACCOUNT' || cart.customer)).map(m => <div className="field" key={m}><label htmlFor={`pay-${m}`}>{t(`till.method.${m}`)}</label>{m === 'CASH_LBP' ? <NumInput id={`pay-${m}`} value={paying.paid[m] ?? null} onValue={n => pay({ ...paying.paid, [m]: n })} /> : <MoneyInput id={`pay-${m}`} cents={paying.paid[m] ?? null} onCents={n => pay({ ...paying.paid, [m]: n })} />}
        {m === 'ACCOUNT' && paying.balance && <small>{paying.balance.ahead ? t('receivables.ahead', { amount: money(paying.balance.ahead) }) : t('receivables.owes', { amount: money(paying.balance.owed) })}</small>}</div>)}
        {plan?.change && rate && <div className="field"><label htmlFor="pay-change">{t('till.changeIn')}</label><select id="pay-change" value={paying.change} onChange={e => setPaying({ ...paying, change: e.target.value as Change })}>{CHANGE.map(c => <option key={c} value={c}>{t(`till.changeIn.${c}`)}</option>)}</select></div>}</div>
      <p role="status" className="till-left"><strong>{trouble || (plan?.left ? t('till.left', { amount: money(plan.left) }) : plan?.change ? `${t('till.change')}: ${changeText(plan.change, money)}` : t('till.exact'))}</strong></p>
      {bad}<div className="row"><button className="btn btn-main" disabled={busy || !plan || plan.left > 0}>{t('till.finish')}</button><button type="button" className="btn" onClick={() => { setPaying(null); setError('') }}>{t('common.cancel')}</button></div></form></Dialog>}
    {done && <Dialog title={t('till.done', { number: done.number })} onClose={() => setDone(null)}>{done.change && <p className="till-left"><strong>{`${t('till.change')}: ${changeText(done.change, money)}`}</strong></p>}
      <div className="row"><button type="button" className="btn btn-main" autoFocus onClick={() => { setDone(null); setTimeout(() => box.current?.focus()) }}>{t('till.next')}</button><PrintSheet label={t('till.print')}><Receipt slip={done.receipt} /></PrintSheet><Link className="btn" href={`/admin/till/sales/${done.id}`}>{t('till.see')}</Link></div></Dialog>}
    {approval}</>
}
const changeText = (c: { usd: number; lbp: number }, money: (n: number) => string) => [...(c.usd ? [money(c.usd)] : []), ...(c.lbp ? [lbpText(c.lbp)] : [])].join(' + ') || money(0)
