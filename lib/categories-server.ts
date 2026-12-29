import { Prisma } from '@prisma/client'
import { CATEGORY_DEPTH, INSIDE, above, below, categoryTree, type CategoryRow } from '@/lib/category-tree'
import { db } from '@/lib/prisma'
import { lockCodes } from '@/lib/products'
import { slugify } from '@/lib/slug'
import { userError } from '@/lib/user-error'

type Tx = Prisma.TransactionClient
export const categories = async (where: Prisma.CollectionWhereInput = {}) => categoryTree(await db.collection.findMany({ where, select: { id: true, name: true, parentId: true } }))
// Every category under its path, for a report's own query.
export const CATEGORY_NAMES = Prisma.sql`(SELECT c."id", concat_ws(${INSIDE}, b."name", a."name", c."name") AS "name" FROM "Collection" c LEFT JOIN "Collection" a ON a."id" = c."parentId" LEFT JOIN "Collection" b ON b."id" = a."parentId")`
const all = (tx: Tx): Promise<CategoryRow[]> => tx.collection.findMany({ select: { id: true, name: true, parentId: true } })
// The same name may be used again, but not next to itself.
function freeName(rows: CategoryRow[], name: string, parentId: string | null, self: string) {
  if (rows.some(r => r.id !== self && (r.parentId ?? null) === parentId && r.name.toLowerCase() === name.toLowerCase())) throw userError('categories.err.taken', 409, undefined, { name })
}

// `id` empty: a new one. Its products join the categories it is now inside, and leave those it is no longer in, unless something
// else in there still has them.
export async function saveCategory(id: string, raw: Record<string, unknown>) {
  const name = String(raw.name ?? '').trim().slice(0, 120), description = String(raw.description ?? '').trim().slice(0, 1000) || null
  if (!name) throw userError('categories.err.name')
  if (name.includes(INSIDE.trim())) throw userError('categories.err.sign')
  return db.$transaction(async tx => {
    // Products are saved under the same lock, so none slips in between.
    await lockCodes(tx)
    const rows = await all(tx), was = rows.find(r => r.id === id)
    if (id && !was) throw userError('categories.err.gone', 404)
    const parentId = raw.parentId === undefined ? was?.parentId ?? null : String(raw.parentId ?? '') || null
    if (parentId && !rows.some(r => r.id === parentId)) throw userError('categories.err.gone', 404)
    const under = id ? below(rows, id) : []
    if (parentId && (parentId === id || under.includes(parentId))) throw userError('categories.err.loop')
    const tall = 1 + Math.max(0, ...under.map(u => above(rows, u).indexOf(id) + 1))
    if ((parentId ? above(rows, parentId).length + 1 : 0) + tall > CATEGORY_DEPTH) throw userError('categories.err.deep', 400, undefined, { max: CATEGORY_DEPTH })
    freeName(rows, name, parentId, id)
    if (!was) {
      const last = await tx.collection.aggregate({ _max: { sortOrder: true } })
      // One inside another gets no button on the till by itself: a shop with 25 categories has 100 of those.
      return { name, parentId, id: (await tx.collection.create({ data: { name, description, parentId, tillHidden: !!parentId, slug: `${slugify(name).slice(0, 80) || 'category'}-${crypto.randomUUID().slice(0, 8)}`, sortOrder: (last._max.sortOrder ?? -1) + 1 } })).id }
    }
    await tx.collection.update({ where: { id }, data: { name, description, parentId } })
    const now = rows.map(r => (r.id === id ? { ...r, parentId } : r)), old = above(rows, id), next = above(now, id)
    for (const c of old.filter(x => !next.includes(x))) await tx.$executeRaw`DELETE FROM "CollectionProduct" p WHERE p."collectionId" = ${c} AND p."productId" IN (SELECT "productId" FROM "CollectionProduct" WHERE "collectionId" = ${id})
      AND NOT EXISTS (SELECT 1 FROM "CollectionProduct" o WHERE o."productId" = p."productId" AND o."collectionId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(below(now, c))}::jsonb)))`
    for (const c of next.filter(x => !old.includes(x))) await tx.$executeRaw`INSERT INTO "CollectionProduct" ("collectionId", "productId", "sortOrder") SELECT ${c}, p."productId", (SELECT COALESCE(max("sortOrder"), -1) FROM "CollectionProduct" WHERE "collectionId" = ${c})::int + (row_number() OVER (ORDER BY p."sortOrder", p."productId"))::int
      FROM "CollectionProduct" p WHERE p."collectionId" = ${id} ON CONFLICT DO NOTHING`
    return { id, name, parentId }
  }, { timeout: 30_000 })
}
// The products stay; they are only no longer in this category. What was inside it moves up one place.
export async function deleteCategory(id: string) {
  return db.$transaction(async tx => {
    await lockCodes(tx)
    const rows = await all(tx), was = rows.find(r => r.id === id)
    if (!was) throw userError('categories.err.gone', 404)
    const inside = rows.filter(r => r.parentId === id), rest = rows.filter(r => r.id !== id)
    for (const c of inside) freeName(rest, c.name, was.parentId ?? null, c.id)
    if (inside.length) await tx.collection.updateMany({ where: { parentId: id }, data: { parentId: was.parentId ?? null } })
    await tx.collection.delete({ where: { id } })
    return { name: was.name, inside: inside.map(c => c.name) }
  }, { timeout: 30_000 })
}
