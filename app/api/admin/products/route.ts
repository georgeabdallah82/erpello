import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'

export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  const body = await req.json()
  const product = await createProduct(readProduct(body, body.give === true), body.give === true ? { barcodes: body.barcodes === true } : undefined)
  await audit(actor.id, 'product.created', 'Product', product.id, { name: product.name, sku: product.sku })
  return reply({ id: product.id, sku: product.sku }, 201)
})
