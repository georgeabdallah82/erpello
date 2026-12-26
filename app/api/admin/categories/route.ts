import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { slugify } from '@/lib/slug'
import { userError } from '@/lib/user-error'

// Product categories (the "Collection" tables).
async function read(req: Request, self?: string) {
  const body = await req.json() as Record<string, unknown>, id = self ?? String(body.id ?? '')
  const name = String(body.name ?? '').trim().slice(0, 120), description = String(body.description ?? '').trim().slice(0, 1000) || null
  if (!name) throw userError('categories.err.name')
  if (await db.collection.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, NOT: { id } }, select: { id: true } })) throw userError('categories.err.taken', 409, undefined, { name })
  return { id, name, description }
}
export const POST = route(async req => {
  const actor = await requirePermission('collections.manage')
  const { name, description } = await read(req, '')
  const last = await db.collection.aggregate({ _max: { sortOrder: true } })
  const category = await db.collection.create({ data: { name, description, slug: `${slugify(name).slice(0, 80) || 'category'}-${crypto.randomUUID().slice(0, 8)}`, sortOrder: (last._max.sortOrder ?? -1) + 1 } })
  await audit(actor.id, 'category.created', 'Collection', category.id, { name })
  return reply({ id: category.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('collections.manage')
  const { id, name, description } = await read(req)
  if (!(await db.collection.updateMany({ where: { id }, data: { name, description } })).count) throw userError('categories.err.gone', 404)
  await audit(actor.id, 'category.updated', 'Collection', id, { name })
  return reply({ ok: true })
})
// The products stay; they are only no longer in this category.
export const DELETE = route(async req => {
  const actor = await requirePermission('collections.manage')
  const id = String((await req.json()).id ?? ''), category = await db.collection.findUnique({ where: { id }, select: { name: true } })
  if (!category) throw userError('categories.err.gone', 404)
  await db.collection.delete({ where: { id } })
  await audit(actor.id, 'category.deleted', 'Collection', id, category)
  return reply({ ok: true })
})
