import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { holdProducts } from '@/lib/costs'
import { db } from '@/lib/prisma'
import { PRODUCT_STATUSES } from '@/lib/product-input'
import { addToCategories, deleteProducts } from '@/lib/products'
import { userError } from '@/lib/user-error'

// One action on the products ticked in the list: a status, a category to join, or delete.
export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  const body = await req.json() as { ids?: unknown; action?: unknown; categoryId?: unknown }
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))]
  if (!ids.length || ids.length > 100) throw userError('error.invalid')
  if (body.action === 'DELETE') {
    const { deleted, kept } = await deleteProducts(ids)
    if (deleted.length) await audit(actor.id, 'product.deleted', 'Product', undefined, { products: deleted.map(p => ({ id: p.id, name: p.name, sku: p.sku })) })
    return reply({ count: deleted.length, kept: kept.map(p => p.name) })
  }
  if (body.action === 'ADD_CATEGORY') {
    const categoryId = String(body.categoryId ?? '')
    const count = await db.$transaction(async tx => addToCategories(tx, (await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(p => p.id), [categoryId]))
    await audit(actor.id, 'product.categorised', 'Collection', categoryId, { ids, count })
    return reply({ count, kept: [] })
  }
  const status = PRODUCT_STATUSES.find(s => s === body.action)
  if (!status) throw userError('error.invalid')
  const { count } = await db.$transaction(async tx => { await holdProducts(tx, ids); return tx.product.updateMany({ where: { id: { in: ids } }, data: { status } }) })
  await audit(actor.id, 'product.status_changed', 'Product', undefined, { ids, status, count })
  return reply({ count, kept: [] })
})
