import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getI18n } from '@/lib/i18n/server'
import { duplicateProduct } from '@/lib/products'

export const POST = route(async (_req, { params }: { params: Promise<{ id: string }> }) => {
  const actor = await requirePermission('products.manage')
  const { id } = await params, { t } = await getI18n()
  const copy = await duplicateProduct(id, name => t('products.copyName', { name }))
  await audit(actor.id, 'product.duplicated', 'Product', copy.id, { name: copy.name, from: id })
  return reply({ id: copy.id }, 201)
})
