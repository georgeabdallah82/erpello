import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { readProduct } from '@/lib/product-input'
import { deleteProducts, updateProduct } from '@/lib/products'
import { userError } from '@/lib/user-error'

type Context = { params: Promise<{ id: string }> }

export const PATCH = route(async (req, { params }: Context) => {
  const actor = await requirePermission('products.manage')
  const body = await req.json(), { id } = await params
  const { product, changed } = await updateProduct(id, readProduct(body, body.give === true), body.updatedAt, body.give === true ? { barcodes: body.barcodes === true } : undefined)
  await audit(actor.id, 'product.updated', 'Product', id, { name: product.name, changed })
  return reply({ id })
})

export const DELETE = route(async (_req, { params }: Context) => {
  const actor = await requirePermission('products.manage')
  const { deleted, kept } = await deleteProducts([(await params).id])
  if (kept.length) throw userError('products.err.used', 409)
  if (!deleted.length) throw userError('products.err.gone', 404)
  await audit(actor.id, 'product.deleted', 'Product', deleted[0].id, { name: deleted[0].name, sku: deleted[0].sku })
  return reply({ ok: true })
})
