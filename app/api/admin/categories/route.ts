import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { deleteCategory, saveCategory } from '@/lib/categories-server'

// Product categories (the "Collection" tables).
export const POST = route(async req => {
  const actor = await requirePermission('collections.manage')
  const { id, name, parentId } = await saveCategory('', await req.json())
  await audit(actor.id, 'category.created', 'Collection', id, { name, parentId })
  return reply({ id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('collections.manage')
  // Without an id nothing is found, rather than a new one made.
  const body = await req.json() as Record<string, unknown>, { id, name, parentId } = await saveCategory(String(body.id || '-'), body)
  await audit(actor.id, 'category.updated', 'Collection', id, { name, parentId })
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('collections.manage')
  const id = String((await req.json()).id ?? '')
  await audit(actor.id, 'category.deleted', 'Collection', id, await deleteCategory(id))
  return reply({ ok: true })
})
