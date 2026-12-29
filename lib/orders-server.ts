import { Prisma } from '@prisma/client'
import { companyToday, day, readDay } from '@/lib/batches'
import { inUnits } from '@/lib/measures'
import { nextShare } from '@/lib/packs'
import { MAX_AMOUNT, addDays } from '@/lib/payables'
import { db } from '@/lib/prisma'
import { sellerOf } from '@/lib/salespeople-server'
import { findCustomers, holdCustomer, insertInvoice, openMonth, optional, owedBy, priceLines, readLines, readMoney, reasonOf, refOf, together, withinLimit } from '@/lib/receivables-server'
import { readSerials } from '@/lib/serials'
import { holdSerials, freeSerials } from '@/lib/serials-server'
import { TIMES, lockShelves, nextNumber, openLocation, readQuantity, shelves, unitKey, type Tx } from '@/lib/stock'
import type { DeliveryStatus, DeliveryView, OrderKind, OrderState, OrderView, QuoteState, QuoteView } from '@/lib/orders'
import { userError } from '@/lib/user-error'
import { addLines } from '@/lib/vat'

// Quotes, orders and deliveries (docs/decisions/022-orders.md). An order sets goods aside on its location's shelves; a delivery
// that arrived makes the invoice, which takes them out of stock and puts what is owed on the customer's account. So stock, VAT,
// money and the books go through the one path every invoice has.
// Held in this order by every save: the customer, the order, the shelves.
type Line = Prisma.SalesOrderLineGetPayload<object>
async function holdOrder(tx: Tx, id: unknown, kind: OrderKind) {
  const key = String(id ?? ''), found = await tx.salesOrder.findUnique({ where: { id: key }, select: { userId: true, kind: true } })
  if (found?.kind !== kind) throw userError('orders.err.gone', 404)
  const customer = await holdCustomer(tx, found.userId)
  await tx.$queryRaw`SELECT 1 AS ok FROM "SalesOrder" WHERE "id" = ${key} FOR UPDATE`
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: key }, include: { lines: { orderBy: { position: 'asc' } } } })
  // Changed to another customer while this waited: the wrong one is held.
  if (order.userId !== customer.id) throw userError('orders.err.changed', 409)
  return { order, customer }
}
// How many of each line are on their way.
async function outOf(tx: Pick<Tx, '$queryRaw'>, orderId: string) {
  const rows = await tx.$queryRaw<{ id: string; n: number }[]>`SELECT x."orderLineId" AS id, sum(x."quantity")::int AS n FROM "SalesDeliveryLine" x JOIN "SalesDelivery" d ON d."id" = x."deliveryId" WHERE d."orderId" = ${orderId} AND d."status" = 'OUT' GROUP BY 1`
  return new Map(rows.map(r => [r.id, r.n]))
}

// ---- Goods set aside ----
// The shelf of every line whose product is counted, at the order's location, held until this save ends.
async function shelvesOf(tx: Tx, locationId: string | null, lines: Line[]) {
  const counted = new Set((await tx.product.findMany({ where: { id: { in: lines.flatMap(l => l.productId ?? []) }, trackInventory: true }, select: { id: true } })).map(p => p.id))
  const goods = lines.flatMap(l => (l.productId && counted.has(l.productId) ? [{ line: l, unit: { productId: l.productId, variantId: l.variantId } }] : []))
  if (!goods.length || !locationId) return new Map<string, { id: string; free: number }>()
  const at = await shelves(tx, locationId, together(goods.map(g => ({ ...g.unit, measure: 'PIECE', quantity: 1 })))), held = await lockShelves(tx, [...new Set(at.values())]), rows = new Map([...held].map(([id, s]) => [id, { id, free: s.quantity - s.reserved }]))
  // Lines of one item share one shelf, and so one count of what is free.
  return new Map(goods.map(g => [g.line.id, rows.get(at.get(unitKey(g.unit))!)!]))
}
async function setAside(tx: Tx, changes: { line: string; shelf: string; delta: number }[]) {
  const work = changes.filter(c => c.delta)
  if (!work.length) return
  await tx.$executeRaw`UPDATE "InventoryItem" i SET "reserved" = i."reserved" + w.n FROM (SELECT x.shelf, sum(x.delta)::int AS n FROM jsonb_to_recordset(${JSON.stringify(work)}::jsonb) AS x(shelf text, delta int) GROUP BY 1) w WHERE i."id" = w.shelf`
  await tx.$executeRaw`UPDATE "SalesOrderLine" l SET "reserved" = l."reserved" + w.delta FROM jsonb_to_recordset(${JSON.stringify(work)}::jsonb) AS w(line text, delta int) WHERE l."id" = w.line`
}
// Everything an order holds goes back to being free.
async function letGo(tx: Tx, order: { locationId: string | null; lines: Line[] }) {
  const held = order.lines.filter(l => l.reserved > 0)
  if (!held.length) return
  // By the shelves themselves: the product may no longer be counted.
  const rows = await tx.inventoryItem.findMany({ where: { locationId: order.locationId!, OR: together(held.map(l => ({ productId: l.productId!, variantId: l.variantId, measure: l.measure, quantity: 1 }))).map(u => ({ productId: u.productId, variantId: u.variantId })) }, select: { id: true, productId: true, variantId: true } }), at = new Map(rows.map(r => [unitKey(r), r.id]))
  await lockShelves(tx, rows.map(r => r.id))
  await setAside(tx, held.map(l => ({ line: l.id, shelf: at.get(unitKey({ productId: l.productId!, variantId: l.variantId }))!, delta: -l.reserved })))
}
// As much of what is still to deliver as there is, the first lines first. What there isn't enough of waits.
async function holdGoods(tx: Tx, order: { locationId: string | null; lines: Line[] }) {
  const at = await shelvesOf(tx, order.locationId, order.lines), changes: Parameters<typeof setAside>[1] = []
  for (const l of order.lines) {
    const s = at.get(l.id), n = s ? Math.min(Math.max(0, s.free), l.quantity - l.delivered - l.reserved) : 0
    if (s && n > 0) { s.free -= n; changes.push({ line: l.id, shelf: s.id, delta: n }) }
  }
  await setAside(tx, changes)
}
const fresh = (tx: Tx, id: string) => tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: 'asc' } } } })

// ---- Quotes and orders ----
// New, or changed (`id`, with the `version` the page showed). `confirm`: an order at once, not a draft. An order in use can be
// changed until all of it is delivered; what was delivered stays on it.
export async function saveOrder(actorId: string, kind: OrderKind, input: Record<string, unknown>, id: string | null = null) {
  const raw = readLines(input.lines), clientRef = id ? '' : refOf(input.clientRef), keys = (input.lines as { id?: unknown }[]).map(l => (id && l.id ? String(l.id) : null)), today = await companyToday()
  const orderedOn = readDay(input.orderedOn) ?? readDay(today)!, wantedOn = readDay(input.wantedOn) ?? (kind === 'QUOTE' ? readDay(addDays(day(orderedOn), 14)) : null)
  if (day(orderedOn) > today) throw userError('bills.err.future')
  if (wantedOn && (wantedOn < orderedOn || day(wantedOn) > addDays(day(orderedOn), 3660))) throw userError(kind === 'QUOTE' ? 'quotes.err.until' : 'orders.err.wanted')
  if (new Set(keys.filter(Boolean)).size !== keys.filter(Boolean).length) throw userError('error.invalid')
  return db.$transaction(async tx => {
    let before: Awaited<ReturnType<typeof holdOrder>>['order'] | null = null
    // Two customers are held in the order of their ids, as nothing else ever holds two.
    if (id) { const was = await tx.salesOrder.findUnique({ where: { id }, select: { userId: true } }); for (const c of [...new Set([was?.userId, String(input.customerId ?? '')])].filter(Boolean).sort()) await holdCustomer(tx, c); before = (await holdOrder(tx, id, kind)).order }
    const customer = await holdCustomer(tx, input.customerId), same = id ? null : await tx.salesOrder.findUnique({ where: { clientRef }, include: { lines: true } })
    if (same) return { order: same, before: null, again: true }
    if (!customer.active) throw userError('invoices.err.off', 409, undefined, { name: customer.name })
    if (before && before.version !== input.version) throw userError('orders.err.changed', 409)
    if (before && !['DRAFT', 'OPEN'].includes(before.status)) throw userError('orders.err.ended', 409)
    if (before && (await outOf(tx, before.id)).size) throw userError('orders.err.onTheWay', 409)
    const given = before?.lines.some(l => l.delivered > 0) ?? false
    if (given && before!.userId !== customer.id) throw userError('orders.err.customer', 409)
    const { currency, vatBps, pricesWithVat: vatIncluded } = await tx.companyProfile.findUniqueOrThrow({ where: { id: 1 } }), { lines, goods } = await priceLines(tx, raw, vatBps, vatIncluded), { total, vat } = addLines(lines, vatIncluded)
    if (total < 1 || total > MAX_AMOUNT) throw userError('bills.err.total')
    if (total !== input.total) throw userError('invoices.err.changed', 409)
    const opens = kind === 'ORDER' && (before ? before.status === 'OPEN' : input.confirm === true) || (before?.status === 'DRAFT' && input.confirm === true)
    const locationId = goods.length || input.locationId ? (await openLocation(tx, input.locationId)).id : null
    if (opens && before?.status !== 'OPEN') await agreed(tx, customer, total, input.anyway)
    // What stays on the order keeps its line, so its deliveries still say what they brought.
    const old = new Map(before?.lines.map(l => [l.id, l])), rows = lines.map((l, i) => {
      const o = keys[i] ? old.get(keys[i]!) : undefined
      if (keys[i] && !o) throw userError('orders.err.changed', 409)
      if (o && unitKey({ productId: o.productId ?? '', variantId: o.variantId }) !== unitKey({ productId: l.productId ?? '', variantId: l.variantId })) throw userError('error.invalid')
      if (o && l.quantity < o.delivered) throw userError('orders.err.delivered', 409, undefined, { name: l.description, n: inUnits(o.delivered, o.measure) })
      return { id: o?.id ?? crypto.randomUUID(), was: o, ...l }
    }), kept = new Set(rows.map(r => r.id)), gone = before?.lines.filter(l => !kept.has(l.id)) ?? []
    const lost = gone.find(l => l.delivered > 0)
    if (lost) throw userError('orders.err.delivered', 409, undefined, { name: lost.description, n: inUnits(lost.delivered, lost.measure) })
    if (gone.length && (await tx.salesDeliveryLine.count({ where: { orderLineId: { in: gone.map(l => l.id) } } }))) throw userError('orders.err.wasSent', 409)
    const deliveryTypeId = optional(input.deliveryTypeId, 64)
    if (deliveryTypeId && !(await tx.deliveryType.findFirst({ where: { id: deliveryTypeId, ...(deliveryTypeId === before?.deliveryTypeId ? {} : { active: true }) } }))) throw userError('smallLists.err.gone', 409)
    const seller = await sellerOf(tx, input.salespersonId, before?.salespersonId ?? (await tx.customer.findUniqueOrThrow({ where: { id: customer.id }, select: { salespersonId: true } })).salespersonId)
    const data = { userId: customer.id, salespersonId: seller?.id ?? null, deliveryTypeId, locationId, total, vatAmount: vat, vatBps, vatIncluded, orderedOn, wantedOn, reference: optional(input.reference, 60), notes: optional(input.notes, 500), address: optional(input.address, 300), ...(opens && !before?.confirmedAt ? { confirmedAt: new Date() } : {}) }
    if (!before) {
      const status = kind === 'QUOTE' ? 'OPEN' : opens ? 'OPEN' : 'DRAFT', number = await nextNumber(tx, kind === 'QUOTE' ? 'salesQuote' : 'salesOrder', kind === 'QUOTE' ? 'QT' : 'SO')
      const { id: made } = await tx.salesOrder.create({ data: { ...data, kind, status, number, currency, clientRef, createdById: actorId, lines: { create: rows.map(({ was: _was, ...l }) => l) } } })
      const order = await fresh(tx, made)
      if (status === 'OPEN' && kind === 'ORDER') await holdGoods(tx, order)
      return { order, before: null, again: false }
    }
    // Both places held at once, in their usual order, before anything moves between them.
    if (before.status === 'OPEN' && before.locationId !== locationId) await lockShelves(tx, (await tx.inventoryItem.findMany({ where: { locationId: { in: [before.locationId, locationId].flatMap(l => l ?? []) }, productId: { in: [...before.lines, ...rows].flatMap(l => l.productId ?? []) } }, select: { id: true } })).map(i => i.id))
    await letGo(tx, before)
    if (gone.length) await tx.salesOrderLine.deleteMany({ where: { id: { in: gone.map(l => l.id) } } })
    for (const { was, id: line, ...l } of rows) { if (was) await tx.salesOrderLine.update({ where: { id: line }, data: l }); else await tx.salesOrderLine.create({ data: { ...l, id: line, orderId: before.id } }) }
    const left = rows.some(r => r.quantity > (r.was?.delivered ?? 0)), ended = kind === 'ORDER' && given && !left
    await tx.salesOrder.update({ where: { id: before.id }, data: { ...data, ...(kind === 'ORDER' && opens ? { status: 'OPEN' } : {}), version: { increment: 1 } } })
    const order = await fresh(tx, before.id)
    if (order.kind === 'ORDER' && order.status === 'OPEN') await holdGoods(tx, order)
    // What was still to come was taken off: nothing is left to deliver.
    if (ended) await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'DONE', endedAt: new Date(), endedById: actorId } })
    return { order, before, again: false }
  }, TIMES)
}
// What they owe with this order on top, against what they may owe. Asked again when its goods leave.
async function agreed(tx: Tx, customer: { id: string; name: string; limit: number }, total: number, anyway: unknown) {
  const { owed, ahead } = await owedBy(tx, customer.id)
  withinLimit(customer, owed - ahead + total, anyway)
}
export async function confirmOrder(actorId: string, id: string, input: Record<string, unknown>) {
  return db.$transaction(async tx => {
    const { order, customer } = await holdOrder(tx, id, 'ORDER')
    if (order.status !== 'DRAFT') throw userError('orders.err.changed', 409)
    if (!customer.active) throw userError('invoices.err.off', 409, undefined, { name: customer.name })
    // A draft from a quote may not say yet where its goods leave from.
    const locationId = order.lines.some(l => l.productId) ? (await openLocation(tx, order.locationId ?? input.locationId)).id : order.locationId
    await agreed(tx, customer, order.total, input.anyway)
    await tx.salesOrder.update({ where: { id }, data: { status: 'OPEN', confirmedAt: new Date(), locationId, version: { increment: 1 } } })
    await holdGoods(tx, { locationId, lines: order.lines })
    return order
  }, TIMES)
}
// Goods that came in since are set aside for it.
export async function holdAgain(id: string) {
  return db.$transaction(async tx => {
    const { order } = await holdOrder(tx, id, 'ORDER')
    if (order.status !== 'OPEN') throw userError('orders.err.ended', 409)
    await holdGoods(tx, order)
    return order
  }, TIMES)
}
// Not going to happen, or not the rest of it. What was delivered stays delivered and owed.
export async function endOrder(actorId: string | null, kind: OrderKind, id: string, raw: unknown, declined = false, seen?: Seen) {
  const endReason = declined ? optional(raw, 200) : reasonOf(raw), today = seen ? await companyToday() : ''
  return db.$transaction(async tx => {
    const { order } = await holdOrder(tx, id, kind)
    if (!['DRAFT', 'OPEN'].includes(order.status)) throw userError('orders.err.ended', 409)
    if (seen) stillStands(order, seen, today)
    if ((await outOf(tx, id)).size) throw userError('orders.err.onTheWay', 409)
    await letGo(tx, order)
    const status = declined && kind === 'QUOTE' ? 'DECLINED' : order.lines.some(l => l.delivered > 0) ? 'CLOSED' : 'CANCELLED'
    await tx.salesOrder.update({ where: { id }, data: { status, endedAt: new Date(), endedById: actorId, endReason, answeredBy: seen?.by, version: { increment: 1 } } })
    return { ...order, status }
  }, TIMES)
}
// The customer said yes: an order at the quoted prices, as a draft to look over. The quote stays as it was sent.
// A customer's answer, from the quote's link: only to the quote they were looking at, while it holds.
type Seen = { version: unknown; by: string }
function stillStands(quote: { version: number; wantedOn: Date | null }, seen: Seen, today: string) {
  if (quote.version !== seen.version) throw userError('link.err.changed', 409)
  if (quote.wantedOn && day(quote.wantedOn) < today) throw userError('link.err.expired', 409)
}
export async function acceptQuote(actorId: string | null, id: string, seen?: Seen) {
  const today = readDay(await companyToday())!
  return db.$transaction(async tx => {
    const { order: quote } = await holdOrder(tx, id, 'QUOTE'), made = await tx.salesOrder.findUnique({ where: { quoteId: id } })
    if (made) return { quote, order: made, again: true }
    if (quote.status !== 'OPEN') throw userError('orders.err.ended', 409)
    if (seen) stillStands(quote, seen, day(today))
    const { id: _id, kind: _kind, number: _number, lines, wantedOn: _until, createdAt: _at, updatedAt: _then, linkOffAt: _off, linkVersion: _link, answeredBy: _by, ...same } = quote
    await tx.salesOrder.update({ where: { id }, data: { status: 'ACCEPTED', endedAt: new Date(), endedById: actorId, answeredBy: seen?.by } })
    const order = await tx.salesOrder.create({ data: { ...same, kind: 'ORDER', status: 'DRAFT', number: await nextNumber(tx, 'salesOrder', 'SO'), quoteId: id, orderedOn: today, version: 1, clientRef: `quote:${id}`, createdById: actorId, lines: { create: lines.map(({ id: _l, orderId: _o, ...l }) => l) } } })
    return { quote, order, again: false }
  }, TIMES)
}

// ---- Deliveries ----
// Goods leave for the customer. They stay in stock, set aside, until they arrive. `now`: handed over at once.
// Goods with serial numbers say them here, line by line; they are kept for this delivery until it arrives or comes back.
export async function sendDelivery(actorId: string, input: Record<string, unknown>) {
  const orderId = String(input.orderId ?? ''), clientRef = refOf(input.clientRef), today = await companyToday(), leftOn = readDay(input.leftOn) ?? readDay(today)!, paid = input.now === true && input.paid ? readMoney(input.paid as Record<string, unknown>) : null
  const wanted = (Array.isArray(input.lines) ? input.lines.slice(0, 200) as Record<string, unknown>[] : []).map(l => ({ id: String(l?.id ?? ''), quantity: readQuantity(l?.quantity, 0, 'KG'), serials: readSerials(l?.serials) })).filter(l => l.quantity > 0)
  if (!wanted.length || new Set(wanted.map(l => l.id)).size !== wanted.length) throw userError('deliveries.err.empty')
  if (day(leftOn) > (input.now === true ? today : addDays(today, 365))) throw userError('bills.err.future')
  return db.$transaction(async tx => {
    const { order, customer } = await holdOrder(tx, orderId, 'ORDER'), same = await tx.salesDelivery.findUnique({ where: { clientRef } })
    if (same) return { delivery: same, invoice: null, again: true }
    if (order.status !== 'OPEN') throw userError(order.status === 'DRAFT' ? 'deliveries.err.draft' : 'orders.err.ended', 409)
    const driverId = optional(input.driverId, 64)
    if (driverId && !(await tx.driver.findFirst({ where: { id: driverId, active: true } }))) throw userError('drivers.err.gone', 409)
    const out = await outOf(tx, orderId), at = await shelvesOf(tx, order.locationId, order.lines), more: Parameters<typeof setAside>[1] = []
    for (const w of wanted) {
      const l = order.lines.find(x => x.id === w.id), away = out.get(w.id) ?? 0
      if (!l) throw userError('orders.err.changed', 409)
      if (w.quantity > l.quantity - l.delivered - away) throw userError('deliveries.err.more', 409, undefined, { name: l.description, left: inUnits(l.quantity - l.delivered - away, l.measure) })
      if (l.packSize && w.quantity % l.packSize) throw userError('deliveries.err.pack', 400, undefined, { name: l.description, pack: l.packName! })
      const s = at.get(l.id), need = s ? w.quantity - (l.reserved - away) : 0
      if (s && need > 0) {
        if (need > s.free) throw userError('deliveries.err.short', 409, undefined, { name: l.description, have: inUnits(Math.max(0, w.quantity - need + s.free), l.measure) })
        s.free -= need; more.push({ line: l.id, shelf: s.id, delta: need })
      }
    }
    await setAside(tx, more)
    const { owed, ahead } = await owedBy(tx, customer.id), { total } = worthOf(order, await fresh(tx, orderId).then(o => wanted.map(w => ({ line: o.lines.find(l => l.id === w.id)!, quantity: w.quantity }))))
    withinLimit(customer, owed - ahead + total - (paid?.amount ?? 0), input.anyway)
    const delivery = await tx.salesDelivery.create({ data: { number: await nextNumber(tx, 'salesDelivery', 'DN'), orderId, driverId, leftOn, address: optional(input.address, 300) ?? order.address, note: optional(input.note, 300), clientRef, createdById: actorId, lines: { create: wanted.map(w => ({ orderLineId: w.id, quantity: w.quantity, serials: w.serials })) } } })
    await holdSerials(tx, actorId, delivery, wanted.map(w => { const l = order.lines.find(x => x.id === w.id)!; return { productId: l.productId ?? '', variantId: l.variantId, quantity: w.quantity, codes: w.serials, name: l.description, inventoryId: at.get(l.id)?.id ?? '' } }))
    return { delivery, invoice: input.now === true ? await arrive(tx, actorId, customer, delivery.id, leftOn, paid) : null, again: false }
  }, TIMES)
}
// What some of an order's lines come to. Each part takes its share, so all the parts add up to the order, to the cent.
function worthOf(order: { vatIncluded: boolean }, parts: { line: Line; quantity: number; serials?: string[] }[]) {
  const lines = parts.map(({ line: l, quantity, serials = [] }, position) => {
    const part = (whole: number) => nextShare(whole, l.delivered, quantity, l.quantity)
    return { position, description: l.description, productId: l.productId, variantId: l.variantId, packName: l.packName, packSize: l.packSize, measure: l.measure, quantity, unitPrice: l.unitPrice, discountBps: l.discountBps, vatBps: l.vatBps, taxName: l.taxName, total: part(l.total), vatAmount: part(l.vatAmount), serials }
  })
  return { lines, ...addLines(lines, order.vatIncluded) }
}
// With the customer: the goods leave stock and the invoice is made, in one save. The order is held already.
async function arrive(tx: Tx, actorId: string | null, customer: { id: string; days: number }, id: string, on: Date, paid: ReturnType<typeof readMoney> | null, driverCash?: number) {
  await openMonth(tx, on)
  const d = await tx.salesDelivery.findUniqueOrThrow({ where: { id }, include: { lines: { include: { orderLine: true }, orderBy: { orderLine: { position: 'asc' } } } } }), order = await fresh(tx, d.orderId)
  const { lines, total, vat } = worthOf(order, d.lines.map(l => ({ line: l.orderLine, quantity: l.quantity, serials: l.serials })))
  if (total < 1) throw userError('deliveries.err.free')
  if (paid && paid.amount > total) throw userError('invoices.err.paid')
  // No longer set aside: the invoice takes them off the shelf now.
  const at = await shelvesOf(tx, order.locationId, d.lines.map(l => l.orderLine)), goods = d.lines.flatMap(({ orderLine: l, quantity }) => (at.has(l.id) ? [{ productId: l.productId!, variantId: l.variantId, measure: l.measure, quantity }] : []))
  await setAside(tx, d.lines.flatMap(l => (at.has(l.orderLineId) ? [{ line: l.orderLineId, shelf: at.get(l.orderLineId)!.id, delta: -Math.min(l.quantity, l.orderLine.reserved) }] : [])))
  for (const l of d.lines) await tx.salesOrderLine.update({ where: { id: l.orderLineId }, data: { delivered: { increment: l.quantity } } })
  const invoice = await insertInvoice(tx, actorId, customer, { seller: await sellerOf(tx, order.salespersonId, order.salespersonId), currency: order.currency, vatBps: order.vatBps, vatIncluded: order.vatIncluded, total, vat, lines, goods, locationId: order.locationId, issuedOn: on, dueOn: null, lbpRate: await rateNow(tx), reference: order.reference, notes: order.notes, clientRef: `delivery:${id}`, paid }, id)
  await tx.salesDelivery.update({ where: { id }, data: { status: 'DELIVERED', doneAt: new Date(), doneById: actorId, invoiceId: invoice.id, driverCash } })
  if ((await fresh(tx, d.orderId)).lines.every(l => l.delivered >= l.quantity)) await tx.salesOrder.update({ where: { id: d.orderId }, data: { status: 'DONE', endedAt: new Date(), endedById: actorId } })
  return invoice
}
// The day's rate, when the company keeps one, so the invoice also says pounds.
const rateNow = async (tx: Tx) => (await tx.posExchangeRate.findFirst({ where: { effectiveAt: { lte: new Date() } }, orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }], select: { lbpPerUsd: true } }))?.lbpPerUsd ?? null

async function heldDelivery(tx: Tx, id: string) {
  const found = await tx.salesDelivery.findUnique({ where: { id }, select: { orderId: true } })
  if (!found) throw userError('deliveries.err.gone', 404)
  const held = await holdOrder(tx, found.orderId, 'ORDER')
  return { ...held, delivery: await tx.salesDelivery.findUniqueOrThrow({ where: { id } }) }
}
// `driver`: from a driver's own link. Only what they are carrying, and the cash they took is a note until staff receive it.
type ByDriver = { id: string; cash: number }
const theirs = (delivery: { driverId: string | null }, driver?: ByDriver['id']) => { if (driver && delivery.driverId !== driver) throw userError('deliveries.err.gone', 404) }
export async function deliveryArrived(actorId: string | null, id: string, input: Record<string, unknown>, driver?: ByDriver) {
  const today = await companyToday(), on = readDay(input.on) ?? readDay(today)!, paid = input.paid ? readMoney(input.paid as Record<string, unknown>) : null
  if (day(on) > today) throw userError('bills.err.future')
  return db.$transaction(async tx => {
    const { delivery, customer } = await heldDelivery(tx, id)
    theirs(delivery, driver?.id)
    if (delivery.status === 'DELIVERED') return { delivery, invoice: await tx.customerInvoice.findUniqueOrThrow({ where: { id: delivery.invoiceId! } }), again: true }
    if (delivery.status !== 'OUT') throw userError('deliveries.err.ended', 409)
    if (on < delivery.leftOn) throw userError('deliveries.err.early')
    return { delivery, invoice: await arrive(tx, actorId, customer, id, on, paid, driver?.cash || undefined), again: false }
  }, TIMES)
}
// It came back: the goods stay set aside for the order, to be sent again.
export async function deliveryBack(actorId: string | null, id: string, raw: unknown, driver?: string) {
  const problem = reasonOf(raw)
  return db.$transaction(async tx => {
    const { delivery } = await heldDelivery(tx, id)
    theirs(delivery, driver)
    if (delivery.status !== 'OUT') throw userError('deliveries.err.ended', 409)
    await freeSerials(tx, id)
    return tx.salesDelivery.update({ where: { id }, data: { status: 'BACK', doneAt: new Date(), doneById: actorId, problem } })
  }, TIMES)
}
export async function giveToDriver(id: string, raw: unknown) {
  const driverId = optional(raw, 64)
  return db.$transaction(async tx => {
    const { delivery } = await heldDelivery(tx, id)
    if (delivery.status !== 'OUT') throw userError('deliveries.err.ended', 409)
    if (driverId && !(await tx.driver.findFirst({ where: { id: driverId, active: true } }))) throw userError('drivers.err.gone', 409)
    return tx.salesDelivery.update({ where: { id }, data: { driverId }, include: { driver: true } })
  }, TIMES)
}
export async function saveDriver(id: string | null, input: Record<string, unknown>) {
  const name = optional(input.name, 80), phone = optional(input.phone, 40), active = input.active !== false
  if (!name) throw userError('drivers.err.name')
  if (id && !(await db.driver.findUnique({ where: { id } }))) throw userError('drivers.err.gone', 404)
  // The source gives each driver a private link. The token is there for when that comes; until then nothing opens with it.
  return id ? db.driver.update({ where: { id }, data: { name, phone, active } }) : db.driver.create({ data: { name, phone, token: crypto.randomUUID(), tokenExpiresAt: new Date(0) } })
}
export const driverList = () => db.driver.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], select: { id: true, name: true, phone: true, active: true } })

// ---- Reading ----
export type OrderRow = { id: string; number: string; customerId: string; customer: string; reference: string | null; orderedOn: Date; wantedOn: Date | null; total: number; state: OrderState | QuoteState; short: boolean; late: boolean; seller: string | null }
const PARTS = Prisma.sql`LEFT JOIN LATERAL (SELECT bool_or(l."delivered" > 0) AS some, bool_or(l."reserved" + l."delivered" < l."quantity" AND p."trackInventory") AS short FROM "SalesOrderLine" l LEFT JOIN "Product" p ON p."id" = l."productId" WHERE l."orderId" = o."id") x ON o."kind" = 'ORDER' AND o."status" = 'OPEN'`
const AWAY = Prisma.sql`EXISTS (SELECT 1 FROM "SalesDelivery" d WHERE d."orderId" = o."id" AND d."status" = 'OUT')`
export async function orderList(kind: OrderKind, input: { q: string; customerId: string; view: OrderView | QuoteView; today: string; page: number; size: number }) {
  const { q, today, customerId } = input, status = (...s: string[]) => Prisma.sql`AND o."status" IN (${Prisma.join(s)})`, past = Prisma.sql`o."wantedOn" < ${today}::date`
  const only = kind === 'QUOTE' ? { open: Prisma.sql`${status('OPEN')} AND NOT ${past}`, expired: Prisma.sql`${status('OPEN')} AND ${past}`, accepted: status('ACCEPTED'), lost: status('DECLINED', 'CANCELLED'), all: Prisma.empty }[input.view as QuoteView]
    : { open: status('OPEN'), late: Prisma.sql`${status('OPEN')} AND ${past}`, waiting: Prisma.sql`${status('OPEN')} AND x.short`, ready: Prisma.sql`${status('OPEN')} AND NOT COALESCE(x.short, false) AND NOT ${AWAY}`, out: Prisma.sql`${status('OPEN')} AND NOT COALESCE(x.short, false) AND ${AWAY}`, draft: status('DRAFT'), done: status('DONE', 'CLOSED'), cancelled: status('CANCELLED'), all: Prisma.empty }[input.view as OrderView]
  const from = Prisma.sql`FROM "SalesOrder" o JOIN "Customer" c ON c."id" = o."userId" ${PARTS} WHERE o."kind" = ${kind} AND (${customerId} = '' OR o."userId" = ${customerId}) AND (${q} = '' OR strpos(lower(o."number"), lower(${q})) > 0 OR strpos(lower(COALESCE(o."reference", '')), lower(${q})) > 0 OR strpos(lower(c."name"), lower(${q})) > 0) ${only}`
  const [{ n, sum }] = await db.$queryRaw<{ n: number; sum: number }[]>`SELECT count(*)::int AS n, COALESCE(sum(o."total"), 0)::float8 AS sum ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const first = kind === 'ORDER' && ['open', 'late', 'waiting', 'ready', 'out'].includes(input.view) ? Prisma.sql`o."wantedOn" NULLS LAST, o."createdAt"` : Prisma.sql`o."createdAt" DESC`
  const rows = await db.$queryRaw<OrderRow[]>`SELECT o."id", o."number", o."userId" AS "customerId", c."name" AS customer, (SELECT s."name" FROM "Salesperson" s WHERE s."id" = o."salespersonId") AS seller, o."reference", o."orderedOn"::timestamp, o."wantedOn"::timestamp, o."total", COALESCE(x.short, false) AS short, COALESCE(o."status" = 'OPEN' AND ${past}, false) AS late,
    CASE WHEN o."status" <> 'OPEN' THEN o."status" WHEN o."kind" = 'QUOTE' THEN CASE WHEN ${past} THEN 'EXPIRED' ELSE 'OPEN' END WHEN ${AWAY} THEN 'OUT' WHEN x.some THEN 'PART' ELSE 'OPEN' END AS state
    ${from} ORDER BY ${first}, o."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total: n, sum, page, pages }
}
export async function orderPage(kind: OrderKind, id: string) {
  const order = await db.salesOrder.findUnique({ where: { id }, include: { lines: { orderBy: { position: 'asc' } }, customer: { include: { addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] } } }, location: { select: { name: true } }, salesperson: { select: { name: true } }, deliveryType: { select: { name: true } }, quote: { select: { id: true, number: true } }, order: { select: { id: true, number: true } }, deliveries: { include: { driver: { select: { name: true } }, invoice: { select: { id: true, number: true, total: true } }, lines: true }, orderBy: { createdAt: 'asc' } } } })
  if (order?.kind !== kind) return null
  const today = await companyToday(), out = await outOf(db, id), counted = new Set((await db.product.findMany({ where: { id: { in: order.lines.flatMap(l => l.productId ?? []) }, trackInventory: true }, select: { id: true } })).map(p => p.id))
  const lines = order.lines.map(l => { const away = out.get(l.id) ?? 0, left = l.quantity - l.delivered - away, stock = !!l.productId && counted.has(l.productId); return { ...l, stock, away, left, held: stock ? Math.max(0, l.reserved - away) : left, short: stock && kind === 'ORDER' && order.status === 'OPEN' ? Math.max(0, l.quantity - l.delivered - l.reserved) : 0 } })
  const past = !!order.wantedOn && day(order.wantedOn) < today, state: OrderState | QuoteState = order.status !== 'OPEN' ? order.status as OrderState : kind === 'QUOTE' ? (past ? 'EXPIRED' : 'OPEN') : out.size ? 'OUT' : lines.some(l => l.delivered) ? 'PART' : 'OPEN'
  // What each delivery comes to: its invoice, or what it will be.
  const worth = new Map(order.deliveries.map(d => [d.id, d.invoice?.total ?? worthOf(order, d.lines.map(s => ({ line: order.lines.find(l => l.id === s.orderLineId)!, quantity: s.quantity }))).total]))
  return { order, lines, state, worth, late: order.status === 'OPEN' && past, today }
}
export type DeliveryRow = { id: string; number: string; status: DeliveryStatus; leftOn: Date; orderId: string; order: string; customer: string; phone: string | null; address: string | null; note: string | null; way: string | null; driverId: string | null; driver: string | null; invoiceId: string | null; invoice: string | null; total: number }
export async function deliveryList(input: { q: string; view: DeliveryView; driverId: string; page: number; size: number }) {
  const { q, driverId } = input, where: Prisma.SalesDeliveryWhereInput = {
    ...(input.view === 'all' ? {} : { status: { in: { out: ['OUT'], delivered: ['DELIVERED'], back: ['BACK', 'VOID'] }[input.view] } }), ...(driverId ? { driverId } : {}),
    ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { order: { number: { contains: q, mode: 'insensitive' } } }, { order: { customer: { name: { contains: q, mode: 'insensitive' } } } }] } : {}),
  }
  const total = await db.salesDelivery.count({ where }), pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const found = await db.salesDelivery.findMany({ where, include: { driver: true, invoice: { select: { id: true, number: true, total: true } }, lines: { include: { orderLine: true } }, order: { include: { customer: true, deliveryType: { select: { name: true } } } } }, orderBy: input.view === 'out' ? [{ leftOn: 'asc' }, { createdAt: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * input.size, take: input.size })
  const rows: DeliveryRow[] = found.map(d => ({ id: d.id, number: d.number, status: d.status as DeliveryStatus, leftOn: d.leftOn, orderId: d.orderId, order: d.order.number, customer: d.order.customer.name, phone: d.order.customer.phone, address: d.address, note: d.note, way: d.order.deliveryType?.name ?? null, driverId: d.driverId, driver: d.driver?.name ?? null, invoiceId: d.invoiceId, invoice: d.invoice?.number ?? null, total: d.invoice?.total ?? worthOf(d.order, d.lines.map(l => ({ line: l.orderLine, quantity: l.quantity }))).total }))
  return { rows, total, page, pages }
}
export const deliveryWorth = (order: { vatIncluded: boolean }, lines: { orderLine: Line; quantity: number }[]) => worthOf(order, lines.map(l => ({ line: l.orderLine, quantity: l.quantity }))).total
export async function deliveryPage(id: string) {
  const d = await db.salesDelivery.findUnique({ where: { id }, include: { driver: true, invoice: { select: { id: true, number: true, total: true } }, lines: { include: { orderLine: true }, orderBy: { orderLine: { position: 'asc' } } }, order: { include: { customer: { include: { addresses: { where: { isDefault: true }, take: 1 } } }, location: { select: { name: true } }, deliveryType: { select: { name: true } } } } } })
  return d && { ...d, status: d.status as DeliveryStatus, total: d.invoice?.total ?? worthOf(d.order, d.lines.map(l => ({ line: l.orderLine, quantity: l.quantity }))).total }
}
// Orders holding an item, for the page of its stock.
export const ordersHolding = (productId: string) => db.$queryRaw<{ id: string; number: string; customer: string; size: string | null; reserved: number; waiting: number; wantedOn: Date | null }[]>`SELECT o."id", o."number", c."name" AS customer, v."name" AS size, sum(l."reserved")::int AS reserved, sum(l."quantity" - l."delivered" - l."reserved")::int AS waiting, o."wantedOn"::timestamp
  FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."id" = l."orderId" JOIN "Customer" c ON c."id" = o."userId" LEFT JOIN "ProductVariant" v ON v."id" = l."variantId" WHERE o."kind" = 'ORDER' AND o."status" = 'OPEN' AND l."productId" = ${productId} AND l."delivered" < l."quantity" GROUP BY o."id", c."name", v."name" ORDER BY o."wantedOn" NULLS LAST, o."createdAt" LIMIT 50`
// What came back from customers: credit notes and the till's returns, newest first.
export type ReturnRow = { id: string; kind: 'credit' | 'till'; number: string; on: Date; customer: string | null; from: string; fromId: string; reason: string; total: number; goods: boolean }
export async function returnList(input: { q: string; page: number; size: number }) {
  const { q } = input, all = Prisma.sql`(SELECT n."id", 'credit' AS kind, n."number", n."createdAt" AS at, c."name" AS customer, i."number" AS source, i."id" AS "fromId", n."reason", n."total", n."locationId" IS NOT NULL AS goods FROM "CreditNote" n JOIN "CustomerInvoice" i ON i."id" = n."invoiceId" JOIN "Customer" c ON c."id" = n."userId"
    UNION ALL SELECT r."id", 'till', COALESCE(r."number", ''), r."createdAt", c."name", o."orderNumber", o."id", r."reason", r."refundAmount", EXISTS (SELECT 1 FROM "InventoryMovement" m WHERE m."referenceId" = 'salereturn:' || r."id") FROM "ReturnRequest" r JOIN "Order" o ON o."id" = r."orderId" LEFT JOIN "Customer" c ON c."id" = o."userId")`
  const from = Prisma.sql`FROM ${all} r WHERE ${q} = '' OR strpos(lower(r."number"), lower(${q})) > 0 OR strpos(lower(r.source), lower(${q})) > 0 OR strpos(lower(COALESCE(r.customer, '')), lower(${q})) > 0`
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<ReturnRow[]>`SELECT r."id", r.kind, r."number", r.at AS "on", r.customer, r.source AS "from", r."fromId", r."reason", r."total"::int AS total, r.goods ${from} ORDER BY r.at DESC, r."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total: n, page, pages }
}

// Customers to choose from, with where to deliver. What they owe is for who may see it.
export async function orderCustomers(q: string, id: string, seesOwed: boolean) {
  const found = await findCustomers(q, id), at = new Map((await db.address.findMany({ where: { customerId: { in: found.map(c => c.id) }, isDefault: true } })).map(a => [a.customerId, addressText(a)]))
  return found.map(c => ({ ...c, owed: seesOwed ? c.owed : 0, address: at.get(c.id) ?? '' }))
}
export const addressText = (a: { line1: string; line2: string | null; city: string; phone?: string | null }) => [a.line1, a.line2, a.city].filter(Boolean).join(', ').slice(0, 300)
