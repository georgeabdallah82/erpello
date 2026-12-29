import { categoryTree } from '@/lib/category-tree'
import { db } from '@/lib/prisma'
import { TIMES } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// How the till's screen is laid out: the order of the categories and which have a button; the products that come first, and those with no
// tile. Everything else follows by what sells most. What has no tile is still found by a scan or a search.
export const MAX_TILES = 300
export type TilePick = { id: string; name: string; sku: string }
export async function tillScreen() {
  const [categories, tiles] = await Promise.all([
    db.collection.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, tillHidden: true } }),
    db.tillTile.findMany({ orderBy: [{ position: 'asc' }, { product: { name: 'asc' } }], select: { position: true, product: { select: { id: true, name: true, sku: true } } } }),
  ])
  const path = new Map(categoryTree(await db.collection.findMany({ select: { id: true, name: true, parentId: true } })).map(c => [c.id, c.path]))
  return { categories: categories.map(c => ({ id: c.id, name: path.get(c.id) ?? c.name, hidden: c.tillHidden })), first: tiles.filter(x => x.position !== null).map(x => x.product), hidden: tiles.filter(x => x.position === null).map(x => x.product) }
}
const ids = (raw: unknown) => { const list = Array.isArray(raw) ? raw.map(x => String(x)) : []; if (list.length > MAX_TILES || new Set(list).size !== list.length) throw userError('error.invalid'); return list }
export async function saveTillScreen(raw: Record<string, unknown>) {
  const categories = (Array.isArray(raw.categories) ? raw.categories as Record<string, unknown>[] : []).map(c => ({ id: String(c?.id ?? ''), hidden: c?.hidden === true })), first = ids(raw.first), hidden = ids(raw.hidden), all = [...first, ...hidden]
  ids(all); if (new Set(categories.map(c => c.id)).size !== categories.length || categories.length > 2000) throw userError('error.invalid')
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('till-screen'))`
    if (await tx.product.count({ where: { id: { in: all } } }) !== all.length) throw userError('products.err.gone', 404)
    // Only those the page showed; one made meanwhile keeps its place.
    if (categories.length) await tx.$executeRaw`UPDATE "Collection" c SET "sortOrder" = x.at, "tillHidden" = x.hidden, "updatedAt" = ${new Date()} FROM jsonb_to_recordset(${JSON.stringify(categories.map((c, at) => ({ ...c, at })))}::jsonb) AS x(id text, hidden boolean, at int) WHERE c."id" = x.id AND (c."sortOrder" <> x.at OR c."tillHidden" <> x.hidden)`
    await tx.tillTile.deleteMany({}); await tx.tillTile.createMany({ data: [...first.map((productId, position) => ({ productId, position })), ...hidden.map(productId => ({ productId, position: null }))] })
    return { categories: categories.length, hiddenCategories: categories.filter(c => c.hidden).length, first: first.length, hidden: hidden.length }
  }, TIMES)
}
