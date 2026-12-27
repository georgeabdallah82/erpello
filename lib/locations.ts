import { db } from '@/lib/prisma'
import { slugify } from '@/lib/slug'
import { TIMES, type Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// The places a company keeps stock: shops, warehouses, a van. One of them is the usual one, chosen first everywhere.
// Tables that name a location without letting the database refuse its deletion; tests/db/stock.dbtest.ts fails when a
// new table names one and is in neither list.
export const LOCATION_HISTORY = ['CreditNote', 'CustomerInvoice', 'Fulfillment', 'Order', 'ReturnRequest', 'StockBatch', 'StockTake', 'SupplierReturn'] as const
export const LOCATION_LINKED = ['InventoryItem', 'InventoryTransfer', 'PosRegister', 'PurchaseOrder', 'SalesOrder'] as const

export const locationList = () => db.storeLocation.findMany({ orderBy: [{ isDefault: 'desc' }, { status: 'asc' }, { name: 'asc' }] })
export const openLocations = async () => (await locationList()).filter(l => l.status === 'ACTIVE').map(l => ({ id: l.id, name: l.name }))

type Input = { name: string; address: string | null; phone: string | null; isDefault: boolean; active: boolean }
export function readLocation(raw: unknown): Input {
  const x = (raw ?? {}) as Record<string, unknown>, text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
  const name = text(x.name, 80)
  if (!name) throw userError('locations.err.name')
  return { name, address: text(x.address, 300) || null, phone: text(x.phone, 40) || null, isDefault: x.isDefault === true, active: x.active !== false }
}
// One change to the list of locations at a time, so there is always exactly one usual location.
const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('locations'))`
async function free(tx: Tx, name: string, id?: string) {
  if (await tx.storeLocation.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(id ? { NOT: { id } } : {}) }, select: { id: true } })) throw userError('locations.err.taken', 409, undefined, { name })
}
const columns = (l: Input) => ({ name: l.name, addressJson: l.address ? JSON.stringify({ address: l.address }) : null, phone: l.phone })
export function addressOf(json: string | null): string { try { return json ? String(JSON.parse(json).address ?? '') : '' } catch { return '' } }

export const createLocation = (l: Input) => db.$transaction(async tx => {
  await lock(tx); await free(tx, l.name)
  const first = !(await tx.storeLocation.count({ where: { isDefault: true } })), isDefault = l.isDefault || first
  if (isDefault) await tx.storeLocation.updateMany({ where: { isDefault: true }, data: { isDefault: false } })
  return tx.storeLocation.create({ data: { ...columns(l), isDefault, handle: `${slugify(l.name).slice(0, 80) || 'location'}-${crypto.randomUUID().slice(0, 8)}` } })
}, TIMES)

export const updateLocation = (id: string, l: Input) => db.$transaction(async tx => {
  await lock(tx); await free(tx, l.name, id)
  // Waits for any save that is using the location, so nothing arrives while it is being turned off.
  const [before] = await tx.$queryRaw<{ isDefault: boolean; status: string }[]>`SELECT "isDefault", "status"::text FROM "StoreLocation" WHERE "id" = ${id} FOR UPDATE`
  if (!before) throw userError('locations.err.gone', 404)
  if (!l.active) {
    if (before.isDefault || l.isDefault) throw userError('locations.err.offUsual', 409)
    if (await tx.inventoryItem.count({ where: { locationId: id, quantity: { gt: 0 } } })) throw userError('locations.err.offStock', 409)
    const busy = await tx.inventoryTransfer.count({ where: { status: { in: ['DRAFT', 'IN_TRANSIT'] }, OR: [{ fromLocationId: id }, { toLocationId: id }] } }) + await tx.stockTake.count({ where: { locationId: id, status: 'OPEN' } })
      + await tx.purchaseOrder.count({ where: { locationId: id, status: { in: ['DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED'] } } }) + await tx.salesOrder.count({ where: { locationId: id, kind: 'ORDER', status: { in: ['DRAFT', 'OPEN'] } } })
    if (busy) throw userError('locations.err.offBusy', 409)
  }
  if (l.isDefault) await tx.storeLocation.updateMany({ where: { isDefault: true, NOT: { id } }, data: { isDefault: false } })
  return tx.storeLocation.update({ where: { id }, data: { ...columns(l), status: l.active ? 'ACTIVE' : 'INACTIVE', isDefault: before.isDefault || l.isDefault } })
}, TIMES)

// Only a location nothing ever happened in can be deleted; any other is turned off and stays in the history.
export const deleteLocation = (id: string) => db.$transaction(async tx => {
  await lock(tx)
  const [before] = await tx.$queryRaw<{ name: string; isDefault: boolean }[]>`SELECT "name", "isDefault" FROM "StoreLocation" WHERE "id" = ${id} FOR UPDATE`
  if (!before) throw userError('locations.err.gone', 404)
  if (before.isDefault && await tx.storeLocation.count() > 1) throw userError('locations.err.offUsual', 409)
  const where = { locationId: id }
  const used = await tx.inventoryTransfer.count({ where: { OR: [{ fromLocationId: id }, { toLocationId: id }] } }) + await tx.inventoryItem.count({ where: { ...where, OR: [{ quantity: { not: 0 } }, { movements: { some: {} } }] } })
    + await tx.fulfillment.count({ where }) + await tx.purchaseOrder.count({ where }) + await tx.salesOrder.count({ where }) + await tx.stockBatch.count({ where }) + await tx.stockTake.count({ where }) + await tx.supplierReturn.count({ where })
  if (used) throw userError('locations.err.used', 409)
  await tx.inventoryItem.deleteMany({ where: { locationId: id } })
  await tx.storeLocation.delete({ where: { id } })
  return { name: before.name }
}, TIMES)
