import type { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { adjustStock, readQuantity } from '@/lib/stock'
import { approval, tillItems, tillNow } from '@/lib/till-server'
import { userError } from '@/lib/user-error'

// A barcode nobody knows, scanned at the till: its name and its price make it a product on the spot, with as many as there are on the
// shelf. Someone who may not add products needs a manager. Its cost, category and photo are filled in later, on its own page.
export async function quickItem(actor: Awaited<ReturnType<typeof requirePermission>>, input: Record<string, unknown>) {
  const { shift } = await tillNow(actor.id)
  if (!shift) throw userError('till.err.closed', 409, 'NO_SHIFT')
  const barcode = String(input.barcode ?? '').trim(), quantity = readQuantity(input.quantity, 1, 'PIECE')
  if (!barcode) throw userError('error.invalid')
  const p = readProduct({ name: input.name, sku: '', barcode, basePrice: input.price, status: 'ACTIVE', measure: 'PIECE' }, true)
  if (!p.basePrice) throw userError('quick.err.price')
  let approvedById: string | null = null
  if (!hasPermission(actor, 'products.manage')) { const yes = await approval(actor, input.approval); if (!yes) throw userError('quick.err.manager', 403, 'APPROVAL', { name: p.name }); approvedById = yes.id }
  const product = await createProduct(p, { barcodes: false }), unit = { productId: product.id, variantId: null }
  const put = await adjustStock(actor.id, { unit, locationId: shift.register.locationId, kind: 'add', quantity, reason: String(input.reason || 'New at the till'), seen: undefined })
  return { product, put, approvedById, item: (await tillItems(barcode, String(input.customerId ?? ''), shift.register.locationId))[0] ?? null }
}
