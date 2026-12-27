import { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { readSerials, type SerialKind, type SerialState } from '@/lib/serials'
import { TIMES, fitsSerials, lockShelves, moveStock, openLocation, shelves, sizeName, unitKey, type Tx, type Unit } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Serial numbers: which piece it is. Like batches, they describe stock that is on the shelf already: a shelf may have pieces whose number
// nobody wrote down, never more numbers than pieces. Each move holds the shelves first, as `moveStock` does.
type Move = { ref: string; kind: SerialKind; actorId: string | null; customerId?: string | null; note?: string | null }
type Row = { id: string; code: string }
async function log(tx: Tx, move: Move, rows: Row[]) { if (rows.length) await tx.serialEvent.createMany({ data: rows.map(r => ({ serialId: r.id, kind: move.kind, ref: move.ref || null, customerId: move.customerId ?? null, note: move.note ?? null, actorId: move.actorId })) }) }
// Which of these products have a number on each piece, held so that doesn't change before the save ends.
async function numbered(tx: Tx, ids: string[]) {
  const rows = ids.length ? await tx.$queryRaw<{ id: string; name: string }[]>`SELECT "id", "name" FROM "Product" WHERE "serials" AND "id" IN (${Prisma.join([...new Set(ids)])}) ORDER BY "id" FOR KEY SHARE` : []
  return new Map(rows.map(r => [r.id, r.name]))
}
export type Pieces = Unit & { quantity: number; codes: string[]; name: string }
// How many numbers a line gives: none for goods without them; else one for each piece (`every`), or no more than there are pieces.
function counted<T extends Pieces>(names: Map<string, string>, lines: T[], every: boolean): T[] {
  const seen = new Set<string>()
  for (const l of lines) {
    if (!names.has(l.productId)) { if (l.codes.length) throw userError('serials.err.none', 409, undefined, { name: l.name }); continue }
    if (every ? l.codes.length !== l.quantity : l.codes.length > l.quantity) throw userError('serials.err.count', 409, 'SERIALS', { name: l.name, count: l.quantity, given: l.codes.length })
    for (const code of l.codes) { const key = `${l.productId}:${code}`; if (seen.has(key)) throw userError('serials.err.twice', 400, undefined, { code }); seen.add(key) }
  }
  return lines.filter(l => names.has(l.productId) && l.codes.length)
}
const known = (tx: Tx, lines: Pieces[]) => tx.serialNumber.findMany({ where: { OR: lines.map(l => ({ productId: l.productId, code: { in: l.codes } })) } })
type Known = Awaited<ReturnType<typeof known>>[number]
const refuse = (s: Known, name: string) => userError(s.deliveryId ? 'serials.err.held' : `serials.err.${s.status as SerialState}`, 409, 'SERIALS', { code: s.code, name })

export const numberedOf = async (ids: string[]) => new Set((await db.product.findMany({ where: { id: { in: ids }, serials: true }, select: { id: true } })).map(p => p.id))

// ---- Leaving a shelf ----
// The numbers that leave with some goods. One that nobody wrote down before is written down now. `every`: each piece must say its number.
// `deliveryId`: the delivery they were set aside for. `late`: a sale made offline, where what is wrong is told instead of refused.
export async function takeSerials(tx: Tx, move: Move & { to: Exclude<SerialState, 'ON_SHELF'> }, lines: (Pieces & { inventoryId: string })[], opts: { every: boolean; deliveryId?: string; late?: (name: string, code: string) => void }) {
  const names = await numbered(tx, lines.map(l => l.productId)), { late } = opts
  if (late) for (const l of lines) if (names.has(l.productId) ? l.codes.length !== l.quantity : l.codes.length) { late(l.name, l.codes.join(', ')); if (!names.has(l.productId)) l.codes = [] }
  const work = late ? lines.filter(l => names.has(l.productId) && l.codes.length) : counted(names, lines, opts.every)
  if (!work.length) return
  await lockShelves(tx, [...new Set(work.map(l => l.inventoryId))])
  const found = new Map((await known(tx, work)).map(s => [`${s.productId}:${s.code}`, s])), rows: Row[] = [], fresh: Prisma.SerialNumberCreateManyInput[] = []
  for (const l of work) for (const code of l.codes) {
    const s = found.get(`${l.productId}:${code}`)
    if (!s) { fresh.push({ id: crypto.randomUUID(), productId: l.productId, variantId: l.variantId, code, status: move.to, ref: move.ref }); continue }
    if (s.variantId === l.variantId && s.inventoryId === l.inventoryId && (!s.deliveryId || s.deliveryId === opts.deliveryId)) rows.push(s)
    else if (late) late(l.name, code)
    else if (s.variantId !== l.variantId) throw userError('serials.err.other', 409, 'SERIALS', { code, name: l.name })
    else throw refuse(s, l.name)
  }
  if (rows.length) await tx.serialNumber.updateMany({ where: { id: { in: rows.map(r => r.id) } }, data: { status: move.to, inventoryId: null, deliveryId: null, ref: move.ref } })
  if (fresh.length) await tx.serialNumber.createMany({ data: fresh })
  await log(tx, move, [...rows, ...fresh.map(f => ({ id: f.id!, code: f.code }))])
}
// How many pieces of a shelf have no number: a late sale never takes more, so the shelf still fits its numbers.
export async function unnumbered(tx: Tx, inventoryIds: string[]) {
  const rows = inventoryIds.length ? await tx.$queryRaw<{ id: string; n: number }[]>`SELECT i."id", i."quantity" - count(s."id")::int AS n FROM "InventoryItem" i JOIN "SerialNumber" s ON s."inventoryId" = i."id" WHERE i."id" IN (${Prisma.join(inventoryIds)}) GROUP BY i."id"` : []
  return new Map(rows.map(r => [r.id, r.n]))
}

// ---- Coming onto a shelf ----
// Received, or written down for pieces that are there already. The pieces are on the shelf when this is called. A number that was sold or
// sent away before may come back this way.
export async function putSerials(tx: Tx, move: Move, lines: (Pieces & { inventoryId: string })[]) {
  const work = counted(await numbered(tx, lines.map(l => l.productId)), lines, false)
  if (!work.length) return
  await lockShelves(tx, [...new Set(work.map(l => l.inventoryId))])
  const found = new Map((await known(tx, work)).map(s => [`${s.productId}:${s.code}`, s])), rows: (Row & { inventoryId: string })[] = [], fresh: Prisma.SerialNumberCreateManyInput[] = []
  for (const l of work) for (const code of l.codes) {
    const s = found.get(`${l.productId}:${code}`)
    if (!s) { fresh.push({ id: crypto.randomUUID(), productId: l.productId, variantId: l.variantId, code, status: 'ON_SHELF', inventoryId: l.inventoryId, ref: move.ref || null }); continue }
    if (s.variantId !== l.variantId) throw userError('serials.err.other', 409, 'SERIALS', { code, name: l.name })
    if (s.status === 'ON_SHELF' || s.status === 'AWAY') throw refuse(s, l.name)
    rows.push({ id: s.id, code, inventoryId: l.inventoryId })
  }
  for (const r of rows) await tx.serialNumber.update({ where: { id: r.id }, data: { status: 'ON_SHELF', inventoryId: r.inventoryId, ref: move.ref || null } })
  if (fresh.length) await tx.serialNumber.createMany({ data: fresh })
  await log(tx, move, [...rows, ...fresh.map(f => ({ id: f.id!, code: f.code }))])
  await fitsSerials(tx, work.map(l => l.inventoryId), 'serials.err.room')
}
// ---- Coming back from a document ----
// What left with `from`, for these goods: all of it, or the numbers named when only some comes back. `onto`: the shelf, or null when it is
// not good any more.
export async function backSerials(tx: Tx, from: string, move: Move, lines: (Pieces & { onto: string | null })[], state: 'SOLD' | 'AWAY' = 'SOLD') {
  const out = await tx.serialNumber.findMany({ where: { ref: from, status: state } }), taken = new Set<string>(), put: string[] = []
  if (!out.length) { const l = lines.find(x => x.codes.length); if (l) throw userError('serials.err.notFrom', 409, 'SERIALS', { code: l.codes[0] }); return }
  // The lines that name their numbers first, so a line that doesn't is not given one of them.
  for (const l of [...lines].sort((a, b) => b.codes.length - a.codes.length)) {
    const its = out.filter(s => s.productId === l.productId && s.variantId === l.variantId && !taken.has(s.id)), need = Math.min(l.quantity, its.length)
    const wrong = l.codes.find(c => !its.some(s => s.code === c))
    if (wrong) throw userError('serials.err.notFrom', 409, 'SERIALS', { code: wrong })
    const chosen = l.codes.length ? its.filter(s => l.codes.includes(s.code)) : its
    if (chosen.length !== need) throw userError('serials.err.back', 409, 'SERIALS', { name: l.name, count: need })
    if (!chosen.length) continue
    for (const s of chosen) taken.add(s.id)
    await tx.serialNumber.updateMany({ where: { id: { in: chosen.map(s => s.id) } }, data: l.onto ? { status: 'ON_SHELF', inventoryId: l.onto, ref: move.ref } : { status: 'OFF', ref: move.ref } })
    await log(tx, l.onto ? move : { ...move, kind: 'OFF' }, chosen)
    if (l.onto) put.push(l.onto)
  }
  if (put.length) await fitsSerials(tx, put, 'serials.err.room')
}
// The numbers a document still has out, by item, to choose from.
export async function outWith(ref: string, state: 'SOLD' | 'AWAY' = 'SOLD', tx: Tx | typeof db = db) {
  const map = new Map<string, string[]>()
  for (const s of await tx.serialNumber.findMany({ where: { ref, status: state }, orderBy: { code: 'asc' }, select: { productId: true, variantId: true, code: true } })) map.set(unitKey(s), [...(map.get(unitKey(s)) ?? []), s.code])
  return map
}

// ---- Set aside for a delivery on its way ----
export async function holdSerials(tx: Tx, actorId: string, delivery: { id: string }, lines: (Pieces & { inventoryId: string })[]) {
  const names = await numbered(tx, lines.map(l => l.productId)), work = counted(names, lines, true)
  if (!work.length) return
  await lockShelves(tx, [...new Set(work.map(l => l.inventoryId))])
  const found = new Map((await known(tx, work)).map(s => [`${s.productId}:${s.code}`, s]))
  const fresh = work.map(l => ({ ...l, codes: l.codes.filter(c => !found.has(`${l.productId}:${c}`)) })).filter(l => l.codes.length)
  if (fresh.length) await putSerials(tx, { ref: '', kind: 'ADDED', actorId }, fresh)
  for (const l of work) for (const code of l.codes) { const s = found.get(`${l.productId}:${code}`); if (s && s.variantId !== l.variantId) throw userError('serials.err.other', 409, 'SERIALS', { code, name: l.name }); if (s && (s.inventoryId !== l.inventoryId || s.deliveryId)) throw refuse(s, l.name) }
  await tx.serialNumber.updateMany({ where: { OR: work.map(l => ({ productId: l.productId, code: { in: l.codes } })) }, data: { deliveryId: delivery.id } })
}
export const freeSerials = (tx: Tx, deliveryId: string) => tx.serialNumber.updateMany({ where: { deliveryId }, data: { deliveryId: null } })

// ---- By hand ----
export async function addSerials(actorId: string, input: { unit: Unit; locationId: unknown; codes: unknown }) {
  const codes = readSerials(input.codes)
  if (!codes.length) throw userError('serials.err.empty')
  return db.$transaction(async tx => {
    const location = await openLocation(tx, input.locationId), inventoryId = (await shelves(tx, location.id, [input.unit])).get(unitKey(input.unit))!, shelf = (await lockShelves(tx, [inventoryId])).get(inventoryId)!, name = sizeName(shelf.name, shelf.size)
    if (codes.length > shelf.quantity) throw userError('serials.err.room', 409, 'SERIALS', { name, count: shelf.quantity })
    await putSerials(tx, { ref: '', kind: 'ADDED', actorId }, [{ ...input.unit, inventoryId, quantity: codes.length, codes, name }])
    return { count: codes.length, name, location: location.name }
  }, TIMES)
}
async function held(tx: Tx, id: string) {
  const first = await tx.serialNumber.findUnique({ where: { id }, select: { inventoryId: true } })
  if (!first) throw userError('serials.err.gone', 404)
  if (!first.inventoryId) throw userError('serials.err.notThere', 409)
  const shelf = (await lockShelves(tx, [first.inventoryId])).get(first.inventoryId)!, serial = await tx.serialNumber.findUniqueOrThrow({ where: { id } })
  if (serial.inventoryId !== shelf.id) throw userError('serials.err.notThere', 409)
  if (serial.deliveryId) throw refuse(serial, shelf.name)
  return { serial, shelf }
}
export const serialRef = (id: string) => `serial:${id}`
// Lost or broken. `stock`: the piece leaves the stock too, a loss in the books at what it cost; otherwise only the number does.
export async function removeSerial(actorId: string, id: string, input: { reason: unknown; stock: unknown }) {
  const reason = String(input.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), stock = input.stock === true
  if (reason.length < 3) throw userError('stock.err.reason')
  return db.$transaction(async tx => {
    const { serial, shelf } = await held(tx, id)
    await tx.serialNumber.update({ where: { id }, data: { status: 'OFF', inventoryId: null, ref: serialRef(id) } })
    await log(tx, { ref: serialRef(id), kind: 'OFF', actorId, note: reason }, [serial])
    if (stock) await moveStock(tx, { type: 'DAMAGE', reason, referenceId: serialRef(id), actorId, costed: true }, [{ inventoryId: shelf.id, delta: -1 }])
    return { code: serial.code, name: sizeName(shelf.name, shelf.size), stock }
  }, TIMES)
}
// Typed by mistake: gone, as long as nothing but writing it down happened to it.
export const deleteSerial = (id: string) => db.$transaction(async tx => {
  const { serial, shelf } = await held(tx, id)
  if (await tx.serialEvent.count({ where: { serialId: id, kind: { notIn: ['ADDED', 'RECEIVED'] } } })) throw userError('serials.err.used', 409, undefined, { code: serial.code })
  await tx.serialNumber.delete({ where: { id } })
  return { code: serial.code, productId: serial.productId, name: sizeName(shelf.name, shelf.size) }
}, TIMES)

// ---- Reading ----
export type SerialRow = { id: string; code: string; status: SerialState; productId: string; name: string; size: string | null; sku: string; location: string | null; customerId: string | null; customer: string | null; held: boolean; updatedAt: Date }
export async function serialList(input: { q: string; state: SerialState | ''; productId?: string; page: number; size: number }) {
  const { q, state } = input, productId = input.productId ?? ''
  const from = Prisma.sql`FROM "SerialNumber" s JOIN "Product" p ON p."id" = s."productId" LEFT JOIN "ProductVariant" v ON v."id" = s."variantId" LEFT JOIN "InventoryItem" i ON i."id" = s."inventoryId" LEFT JOIN "StoreLocation" l ON l."id" = i."locationId"
    LEFT JOIN LATERAL (SELECT e."customerId", c."name" FROM "SerialEvent" e JOIN "Customer" c ON c."id" = e."customerId" WHERE e."serialId" = s."id" AND e."kind" = 'SOLD' AND s."status" = 'SOLD' ORDER BY e."createdAt" DESC LIMIT 1) o ON true
    WHERE (${state} = '' OR s."status" = ${state}) AND (${productId} = '' OR s."productId" = ${productId}) AND (${q} = '' OR strpos(s."code", upper(${q})) > 0 OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0 OR strpos(lower(COALESCE(o."name", '')), lower(${q})) > 0)`
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<SerialRow[]>`SELECT s."id", s."code", s."status", s."productId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, l."name" AS location, o."customerId", o."name" AS customer, s."deliveryId" IS NOT NULL AS held, s."updatedAt" ${from} ORDER BY s."updatedAt" DESC, s."code", s."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total: n, page, pages }
}
// Items whose pieces should have numbers and don't yet, by location.
export const missingSerials = () => db.$queryRaw<{ productId: string; variantId: string | null; name: string; size: string | null; location: string; locationId: string; missing: number }[]>`SELECT i."productId", i."variantId", p."name", v."name" AS size, l."name" AS location, i."locationId", (i."quantity" - (SELECT count(*) FROM "SerialNumber" s WHERE s."inventoryId" = i."id"))::int AS missing
  FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId" JOIN "StoreLocation" l ON l."id" = i."locationId" WHERE p."serials" AND i."quantity" > (SELECT count(*) FROM "SerialNumber" s WHERE s."inventoryId" = i."id") ORDER BY lower(p."name"), v."name", l."name" LIMIT 100`
// One number with everything that happened to it, and the documents by name.
export async function serialPage(id: string) {
  const serial = await db.serialNumber.findUnique({ where: { id }, include: { product: { select: { name: true, sku: true } }, variant: { select: { name: true, sku: true } }, shelf: { select: { location: { select: { name: true } } } }, delivery: { select: { id: true, number: true } }, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { customer: { select: { id: true, name: true } } } } } })
  if (!serial) return null
  const ids = (kind: string) => serial.events.flatMap(e => (e.ref?.startsWith(`${kind}:`) ? [e.ref.slice(kind.length + 1)] : [])), docs = new Map<string, { number: string; href: string }>()
  const put = (kind: string, rows: { id: string; number: string; href: string }[]) => { for (const r of rows) docs.set(`${kind}:${r.id}`, { number: r.number, href: r.href }) }
  const [invoices, credits, sales, returns, receipts, moves, sent, who] = await Promise.all([
    db.customerInvoice.findMany({ where: { id: { in: ids('invoice') } }, select: { id: true, number: true } }), db.creditNote.findMany({ where: { id: { in: ids('creditnote') } }, select: { id: true, number: true } }), db.order.findMany({ where: { id: { in: ids('sale') } }, select: { id: true, orderNumber: true } }),
    db.returnRequest.findMany({ where: { id: { in: ids('salereturn') } }, select: { id: true, number: true, orderId: true } }), db.purchaseReceipt.findMany({ where: { id: { in: ids('purchase') } }, select: { id: true, number: true, purchaseOrderId: true } }), db.inventoryTransfer.findMany({ where: { id: { in: ids('transfer') } }, select: { id: true, reference: true } }),
    db.supplierReturn.findMany({ where: { id: { in: ids('supplierreturn') } }, select: { id: true, number: true, billId: true } }), db.user.findMany({ where: { id: { in: serial.events.flatMap(e => e.actorId ?? []) } }, select: { id: true, name: true } }),
  ])
  put('invoice', invoices.map(x => ({ ...x, href: `/admin/invoices/${x.id}` }))); put('creditnote', credits.map(x => ({ ...x, href: `/admin/credit-notes/${x.id}` }))); put('sale', sales.map(x => ({ id: x.id, number: x.orderNumber, href: `/admin/till/sales/${x.id}` }))); put('salereturn', returns.map(x => ({ id: x.id, number: x.number ?? '', href: `/admin/till/sales/${x.orderId}` })))
  put('purchase', receipts.map(x => ({ ...x, href: `/admin/purchase-orders/${x.purchaseOrderId}` }))); put('transfer', moves.map(x => ({ id: x.id, number: x.reference, href: `/admin/transfers/${x.id}` }))); put('supplierreturn', sent.map(x => ({ ...x, href: `/admin/bills/${x.billId}` })))
  return { serial, docs, who: new Map(who.map(u => [u.id, u.name])) }
}
// What stands on a shelf and isn't promised to a delivery, to choose from.
export const onShelf = async (x: Unit & { locationId: string }) => (await db.serialNumber.findMany({ where: { productId: x.productId, variantId: x.variantId, status: 'ON_SHELF', deliveryId: null, shelf: { locationId: x.locationId } }, orderBy: { code: 'asc' }, take: 300, select: { code: true } })).map(s => s.code)
