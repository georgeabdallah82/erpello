import { cache } from 'react'
import { isUniqueConflict } from '@/lib/error-classify'
import { EXEMPT, VAT, type FeeRow, type ListKind, type TaxRow } from '@/lib/lists'
import { MAX_CENTS } from '@/lib/money'
import { hasFeature } from '@/lib/company/features'
import { db } from '@/lib/prisma'
import type { Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'
import { MAX_VAT } from '@/lib/vat'

// The short lists, on the database. Nothing is deleted: what is off is not offered any more, and whatever used it keeps it.
const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
const TAX = { id: true, name: true, printName: true, bps: true, active: true } as const
const FIRST = [VAT, EXEMPT]
export async function taxesIn(tx: Pick<Tx, 'tax'>): Promise<TaxRow[]> {
  const rows = await tx.tax.findMany({ select: TAX, orderBy: [{ active: 'desc' }, { name: 'asc' }] })
  return [...FIRST.flatMap(id => rows.filter(r => r.id === id)), ...rows.filter(r => !FIRST.includes(r.id))]
}
// Once for each page that is opened.
export const taxes = cache(() => taxesIn(db))
export const feesOn = async (): Promise<FeeRow[]> => !await hasFeature('fees') ? [] : db.fee.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, amount: true, bps: true, taxId: true, always: true, active: true } })
export const reasonsOn = async (tx: Pick<Tx, 'discountReason'> = db) => !await hasFeature('discountReasons') ? [] : tx.discountReason.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } })
export const deliveryTypesOn = async (also?: string | null) => !also && !await hasFeature('deliveryTypes') ? [] : db.deliveryType.findMany({ where: { OR: [{ active: true }, ...(also ? [{ id: also }] : [])] }, orderBy: { name: 'asc' }, select: { id: true, name: true, price: true, active: true } })

const bps = (raw: unknown, min: number, max: number) => { const n = Number(raw ?? 0), v = Math.round(n * 100); if (!Number.isFinite(n) || v < min || v > max || Math.abs(v - n * 100) > 1e-6) throw userError('smallLists.err.percent'); return v }
const cents = (raw: unknown) => { if (!Number.isInteger(raw) || (raw as number) < 1 || (raw as number) > MAX_CENTS) throw userError('bills.err.amount'); return raw as number }
// One row of a list, new or changed. The first two taxes can't be turned off, and the one without VAT has none.
export async function saveRow(kind: ListKind, id: string | null, raw: Record<string, unknown>): Promise<{ id: string; name: string | null }> {
  const name = text(raw.name, 80), active = raw.active !== false, own = kind === 'taxes' && FIRST.includes(id ?? '')
  if (name.length < 2 && !(own && !name)) throw userError('smallLists.err.name')
  const all = { select: { id: true, name: true } } as const
  if (id && !await ({ taxes: () => db.tax.count({ where: { id } }), fees: () => db.fee.count({ where: { id } }), 'discount-reasons': () => db.discountReason.count({ where: { id } }), 'delivery-types': () => db.deliveryType.count({ where: { id } }) }[kind])()) throw userError('smallLists.err.gone', 404)
  try {
    if (kind === 'taxes') {
      const data = { name: name || null, printName: text(raw.printName, 80) || null, bps: id === EXEMPT ? 0 : bps(raw.percent, 0, MAX_VAT), active: own || active }
      return id ? await db.tax.update({ where: { id }, data, ...all }) : await db.tax.create({ data, ...all })
    }
    if (kind === 'fees') {
      const taxId = text(raw.taxId, 64) || null, data = { name, amount: raw.percent ? null : cents(raw.amount), bps: raw.percent ? bps(raw.percent, 1, 10_000) : null, taxId: taxId === VAT ? null : taxId, always: raw.always === true, active }
      if (data.taxId && !await db.tax.count({ where: { id: data.taxId } })) throw userError('smallLists.err.gone', 404)
      return id ? await db.fee.update({ where: { id }, data, ...all }) : await db.fee.create({ data, ...all })
    }
    if (kind === 'delivery-types') {
      const data = { name, price: raw.price ? cents(raw.price) : null, active }
      return id ? await db.deliveryType.update({ where: { id }, data, ...all }) : await db.deliveryType.create({ data, ...all })
    }
    return id ? await db.discountReason.update({ where: { id }, data: { name, active }, ...all }) : await db.discountReason.create({ data: { name, active }, ...all })
  } catch (e) { if (isUniqueConflict(e)) throw userError('smallLists.err.taken', 409, undefined, { name }); throw e }
}

// ---- Reading ----
// `used`: how many products have the tax, sales a fee or a reason, orders a way to deliver. `worth`: what the fees brought, or what was given away, in cents.
export type ListRow = { id: string; name: string | null; active: boolean; printName?: string | null; bps?: number | null; amount?: number | null; price?: number | null; taxId?: string | null; always?: boolean; used: number; worth?: number }
export async function listRows(kind: ListKind): Promise<ListRow[]> {
  const order = [{ active: 'desc' as const }, { name: 'asc' as const }]
  if (kind === 'taxes') {
    const [rows, used, usual] = await Promise.all([taxes(), db.product.groupBy({ by: ['taxId'], _count: true }), db.product.count({ where: { taxId: null } })]), n = new Map(used.map(u => [u.taxId, u._count]))
    return rows.map(r => ({ ...r, used: (n.get(r.id) ?? 0) + (r.id === VAT ? usual : 0) }))
  }
  if (kind === 'fees') {
    const [rows, used] = await Promise.all([db.fee.findMany({ orderBy: order }), db.orderItem.groupBy({ by: ['feeId'], where: { feeId: { not: null } }, _count: true, _sum: { totalPrice: true } })])
    return rows.map(r => { const u = used.find(x => x.feeId === r.id); return { ...r, used: u?._count ?? 0, worth: u?._sum.totalPrice ?? 0 } })
  }
  if (kind === 'delivery-types') {
    const [rows, used] = await Promise.all([db.deliveryType.findMany({ orderBy: order }), db.salesOrder.groupBy({ by: ['deliveryTypeId'], where: { kind: 'ORDER', deliveryTypeId: { not: null } }, _count: true })])
    return rows.map(r => ({ ...r, used: used.find(x => x.deliveryTypeId === r.id)?._count ?? 0 }))
  }
  const [rows, used] = await Promise.all([db.discountReason.findMany({ orderBy: order }), db.order.groupBy({ by: ['discountReasonId'], where: { discountReasonId: { not: null } }, _count: true, _sum: { givenByHand: true } })])
  return rows.map(r => { const u = used.find(x => x.discountReasonId === r.id); return { ...r, used: u?._count ?? 0, worth: u?._sum.givenByHand ?? 0 } })
}
