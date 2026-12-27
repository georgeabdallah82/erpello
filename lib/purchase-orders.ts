import { addBatches, companyToday, day, readDay, readLot } from '@/lib/batches'
import { averageIn, holdProducts } from '@/lib/costs'
import { getCompanyProfile } from '@/lib/company/profile'
import { scaleOf, type Measure } from '@/lib/measures'
import { nextShare, share, worth, type Pack } from '@/lib/packs'
import { billForDelivery, holdSupplier } from '@/lib/payables-server'
import { db } from '@/lib/prisma'
import { readSerials } from '@/lib/serials'
import { putSerials } from '@/lib/serials-server'
import { TIMES, moveStock, nextNumber, openLocation, readItem, readQuantity, shelves, unitKey, type Tx, type Unit } from '@/lib/stock'
import { openSupplier, readVatPercent } from '@/lib/suppliers'
import { userError } from '@/lib/user-error'

// Buying: an order to a supplier. A draft can change; a placed order is what the supplier was told, so it can't, unless
// it goes back to a draft before anything arrives. Each delivery is recorded by itself (PurchaseReceipt), puts the
// goods on the shelf at the order's cost, and makes the supplier's bill (lib/payables-server.ts).
// `seen` is when the order was last saved as the person's page showed it.
export const MAX_LINES = 500
export const MAX_TOTAL = 1_000_000_000 // 10,000,000.00
export const receiptRef = (id: string) => `purchase:${id}`
export const vatOn = (goods: number, bps: number) => Math.round(goods * bps / 10_000)
// `quantity` is always in pieces (grams, for goods in kilos) and `unitCost` for one of them (a kilo). Bought in packs, the line has its own exact total.
export type Line = Unit & { quantity: number; unitCost: number | null; measure?: Measure; pack?: Pack; total?: number }

export function readLines(raw: unknown): Line[] {
  if (!Array.isArray(raw)) throw userError('error.invalid')
  if (raw.length > MAX_LINES) throw userError('purchases.err.tooMany', 400, undefined, { max: MAX_LINES })
  const lines = raw.map(x => {
    const unitCost = (x as { unitCost?: unknown })?.unitCost ?? null
    if (unitCost !== null && (!Number.isInteger(unitCost) || (unitCost as number) < 0 || (unitCost as number) > MAX_TOTAL)) throw userError('purchases.err.cost')
    // With a pack, the page sends how many packs, and the price of one.
    const item = readItem(x), sent = (x as { pack?: { name?: unknown; size?: unknown } | null })?.pack, quantity = readQuantity((x as { quantity?: unknown })?.quantity, 1, sent ? 'PIECE' : item.measure)
    if (!sent) return { ...item, quantity, unitCost: unitCost as number | null }
    const pack = { name: String(sent.name ?? ''), size: readQuantity(sent.size, 2, item.measure) }, total = quantity * ((unitCost as number | null) ?? 0)
    const each = share(total, scaleOf(item.measure), quantity * pack.size)
    if (each > MAX_TOTAL) throw userError('purchases.err.cost')
    return { ...item, quantity: readQuantity(quantity * pack.size, 1, item.measure), unitCost: unitCost === null ? null : each, pack, total }
  })
  if (!lines.length) throw userError('purchases.err.empty')
  if (new Set(lines.map(unitKey)).size !== lines.length) throw userError('purchases.err.twice')
  if (goodsTotal(lines) > MAX_TOTAL) throw userError('purchases.err.total')
  return lines
}
type Costed = { quantity: number; unitCost: number | null; measure?: Measure; total?: number }
export const lineCost = (l: Costed) => l.total ?? worth(l.quantity, l.unitCost ?? 0, l.measure)
export const goodsTotal = (lines: Costed[]) => lines.reduce((n, l) => n + lineCost(l), 0)
export const addItems = (tx: Tx, purchaseOrderId: string, lines: Line[]) => tx.purchaseOrderItem.createMany({ data: lines.map(l => ({ purchaseOrderId, productId: l.productId, variantId: l.variantId, quantityOrdered: l.quantity, unitCost: l.unitCost, totalCost: lineCost(l), packName: l.pack?.name ?? null, packSize: l.pack?.size ?? null })) })

type Status = 'DRAFT' | 'ORDERED' | 'PARTIALLY_RECEIVED'
async function held(tx: Tx, id: string, seen: unknown, statuses: Status[]) {
  await tx.$queryRaw`SELECT 1 AS ok FROM "PurchaseOrder" WHERE "id" = ${id} FOR UPDATE`
  const order = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: true } })
  if (!order) throw userError('purchases.err.gone', 404)
  if (order.updatedAt.toISOString() !== seen || !statuses.some(s => s === order.status)) throw userError('purchases.err.changed', 409)
  return order
}

export async function saveOrder(actorId: string, id: string | null, input: { supplierId?: unknown; locationId?: unknown; vatPercent?: unknown; expectedOn?: unknown; notes?: unknown; lines?: unknown; seen?: unknown }) {
  const lines = readLines(input.lines), vatBps = readVatPercent(input.vatPercent), expectedOn = readDay(input.expectedOn), notes = String(input.notes ?? '').trim().slice(0, 500) || null
  return db.$transaction(async tx => {
    const before = id ? await held(tx, id, input.seen, ['DRAFT']) : null
    const supplier = input.supplierId ? await openSupplier(tx, input.supplierId) : null, location = await openLocation(tx, input.locationId)
    // Says now, not on delivery day, when an item can't have stock.
    await shelves(tx, location.id, lines)
    // A pack is one the product has, or the one this draft already had.
    const packed = lines.filter(l => l.pack), packs = packed.length ? await tx.productPack.findMany({ where: { productId: { in: packed.map(l => l.productId) } } }) : []
    for (const l of packed) if (![...packs, ...(before?.items ?? []).map(i => ({ productId: i.productId, name: i.packName, size: i.packSize }))].some(p => p.productId === l.productId && p.name === l.pack!.name && p.size === l.pack!.size)) throw userError('packs.err.gone', 409, undefined, { name: l.pack!.name })
    const data = { supplierId: supplier?.id ?? null, locationId: location.id, vatBps, expectedOn, notes, totalCost: goodsTotal(lines) }
    if (id) await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } })
    const order = id ? await tx.purchaseOrder.update({ where: { id }, data }) : await tx.purchaseOrder.create({ data: { ...data, createdById: actorId, number: await nextNumber(tx, 'purchaseOrder', 'PO') } })
    await addItems(tx, order.id, lines)
    return order
  }, TIMES)
}

export const placeOrder = (id: string, seen: unknown) => db.$transaction(async tx => {
  const order = await held(tx, id, seen, ['DRAFT'])
  await openSupplier(tx, order.supplierId); await openLocation(tx, order.locationId)
  const missing = order.items.filter(i => i.unitCost === null).length
  if (missing) throw userError('purchases.err.noCost', 409, undefined, { count: missing })
  return tx.purchaseOrder.update({ where: { id }, data: { status: 'ORDERED', orderedAt: new Date() } })
}, TIMES)

const nothingArrived = async (tx: Tx, id: string) => { if (await tx.purchaseReceipt.count({ where: { purchaseOrderId: id } })) throw userError('purchases.err.arrived', 409) }
export const reopenOrder = (id: string, seen: unknown) => db.$transaction(async tx => { await held(tx, id, seen, ['ORDERED']); await nothingArrived(tx, id); return tx.purchaseOrder.update({ where: { id }, data: { status: 'DRAFT', orderedAt: null } }) }, TIMES)
export const cancelOrder = (id: string, seen: unknown) => db.$transaction(async tx => { await held(tx, id, seen, ['DRAFT', 'ORDERED']); await nothingArrived(tx, id); return tx.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED' } }) }, TIMES)
// The rest is not coming.
export const finishOrder = (id: string, seen: unknown) => db.$transaction(async tx => {
  const order = await held(tx, id, seen, ['PARTIALLY_RECEIVED'])
  return { order: await tx.purchaseOrder.update({ where: { id }, data: { status: 'RECEIVED', receivedAt: new Date() } }), missing: order.items.reduce((n, i) => n + i.quantityOrdered - i.quantityReceived, 0) }
}, TIMES)

// `lines`: what arrived now, by order item, with its lot and expiry date where the box has them.
export async function receiveOrder(actorId: string, id: string, input: { lines?: unknown; receivedOn?: unknown; reference?: unknown; seen?: unknown }) {
  // Read before the save starts: inside it, a second connection could be one that other saves are waiting for.
  const today = await companyToday(), { currency } = await getCompanyProfile(), receivedOn = readDay(input.receivedOn) ?? readDay(today)!, reference = String(input.reference ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || null
  if (day(receivedOn) > today) throw userError('batches.err.future')
  if (!Array.isArray(input.lines) || input.lines.length > MAX_LINES) throw userError('error.invalid')
  const given = (input.lines as Record<string, unknown>[]).map(l => {
    const expiresOn = readDay(l?.expiresOn), quantity = readQuantity(l?.quantity, 0, 'KG')
    return { itemId: String(l?.id ?? ''), quantity, expiresOn, serials: readSerials(l?.serials), lot: quantity && (expiresOn || String(l?.lot ?? '').trim()) ? readLot(l.lot) : null }
  }).filter(l => l.quantity > 0)
  if (!given.length) throw userError('purchases.err.nothing')
  if (new Set(given.map(l => l.itemId)).size !== given.length) throw userError('error.invalid')
  return db.$transaction(async tx => {
    const order = await held(tx, id, input.seen, ['ORDERED', 'PARTIALLY_RECEIVED']), supplier = await holdSupplier(tx, order.supplierId), location = await openLocation(tx, order.locationId)
    await holdProducts(tx, order.items.map(i => i.productId))
    const lines = given.map(g => {
      const item = order.items.find(i => i.id === g.itemId)
      if (!item) throw userError('purchases.err.changed', 409)
      if (g.quantity > item.quantityOrdered - item.quantityReceived) throw userError('purchases.err.more')
      return { ...g, productId: item.productId, variantId: item.variantId, unitCost: item.unitCost!, total: nextShare(item.totalCost, item.quantityReceived, g.quantity, item.quantityOrdered) }
    })
    const month = day(receivedOn).slice(0, 7)
    if (await tx.accountingPeriodClose.findUnique({ where: { month } })) throw userError('purchases.err.closed', 409, undefined, { month })
    const goods = goodsTotal(lines), receipt = await tx.purchaseReceipt.create({ data: { number: await nextNumber(tx, 'purchaseReceipt', 'GR'), purchaseOrderId: id, receivedOn, reference, goodsTotal: goods, vatBps: order.vatBps, vatAmount: vatOn(goods, order.vatBps), createdById: actorId } })
    // The database adds each line to what the order has received, and refuses more than was ordered.
    await tx.purchaseReceiptLine.createMany({ data: lines.map(l => ({ receiptId: receipt.id, orderItemId: l.itemId, productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitCost: l.unitCost, total: l.total, lot: l.lot, expiresOn: l.expiresOn })) })
    const shelf = await shelves(tx, location.id, lines), at = (l: Unit) => shelf.get(unitKey(l))!
    await moveStock(tx, { type: 'RECEIPT', reason: null, referenceId: receiptRef(receipt.id), actorId, costed: false }, lines.map(l => ({ inventoryId: at(l), delta: l.quantity, unitCost: l.unitCost, value: l.total })))
    const names = new Map((await tx.product.findMany({ where: { id: { in: lines.map(l => l.productId) } }, select: { id: true, name: true } })).map(p => [p.id, p.name]))
    await putSerials(tx, { ref: receiptRef(receipt.id), kind: 'RECEIVED', actorId, note: supplier.name }, lines.map(l => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, codes: l.serials, name: names.get(l.productId)!, inventoryId: at(l) })))
    await averageIn(tx, receipt.number, lines)
    const lots = lines.filter(l => l.lot)
    if (lots.length) await addBatches(tx, actorId, location.id, lots.map(l => ({ productId: l.productId, variantId: l.variantId, inventoryId: at(l), batch: { id: '', lot: l.lot!, expiresOn: l.expiresOn && day(l.expiresOn), receivedOn: day(receivedOn), quantity: l.quantity } })))
    const bill = await billForDelivery(tx, supplier, receipt, currency)
    const whole = order.items.every(i => i.quantityReceived + (lines.find(l => l.itemId === i.id)?.quantity ?? 0) === i.quantityOrdered)
    return { receipt, bill, order: await tx.purchaseOrder.update({ where: { id }, data: whole ? { status: 'RECEIVED', receivedAt: new Date() } : { status: 'PARTIALLY_RECEIVED' } }) }
  }, TIMES)
}
