import type { Prisma } from '@prisma/client'
import { runInBackground } from '@/lib/background'
import { holdProducts } from '@/lib/costs'
import { cleanFieldValue } from '@/lib/custom-fields'
import { removeFile } from '@/lib/files'
import { db } from '@/lib/prisma'
import { codesText } from '@/lib/item-codes'
import type { Pack } from '@/lib/packs'
import { withAbove } from '@/lib/category-tree'
import { fillCodes } from '@/lib/next-codes'
import { readProduct, type ProductInput } from '@/lib/product-input'
import { usedProducts, usedVariants } from '@/lib/product-usage'
import { slugify } from '@/lib/slug'
import { userError } from '@/lib/user-error'
import { parseOptionJson } from '@/lib/variant-plan'

// Saving products. Stock is never set here: it changes only through stock movements, so that the shelf, the history
// and the books always agree.
type Tx = Prisma.TransactionClient

// The barcode and SKU rule looks across two tables, which no unique index can do. One save at a time per company, so
// two people can't take the same code in the same moment.
export async function lockCodes(tx: Tx) { await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('product-codes'))` }

// The POS and stock counts look a scanned code up among products and sizes, by barcode or SKU. So a code may belong to
// one item only, whichever kind of code it is.
export async function assertCodesFree(tx: Tx, codes: string[], productId?: string) {
  if (!codes.length) return
  const match = { OR: [{ barcode: { in: codes } }, { sku: { in: codes } }] }
  const product = await tx.product.findFirst({ where: { ...match, ...(productId ? { NOT: { id: productId } } : {}) }, select: { name: true, sku: true, barcode: true } })
  const variant = product ? null : await tx.productVariant.findFirst({ where: { ...match, ...(productId ? { NOT: { productId } } : {}) }, select: { name: true, sku: true, barcode: true, product: { select: { name: true } } } })
  const more = product || variant ? null : await tx.productBarcode.findFirst({ where: { code: { in: codes }, ...(productId ? { NOT: { productId } } : {}) }, select: { code: true, product: { select: { name: true } }, variant: { select: { name: true } } } })
  if (more) throw userError('products.err.codeTaken', 409, undefined, { code: more.code, name: more.variant ? `${more.product.name} (${more.variant.name})` : more.product.name })
  const owner = product ?? variant
  if (!owner) return
  throw userError('products.err.codeTaken', 409, undefined, { code: codes.find(c => c === owner.barcode || c === owner.sku)!, name: variant ? `${variant.product.name} (${variant.name})` : owner.name })
}
type Coded = { sku: string; barcode: string | null; codes?: { code: string }[] }
const codesOf = (p: Coded & { variants: Coded[] }) => [p, ...p.variants].flatMap(x => [x.sku, x.barcode, ...(x.codes ?? []).map(c => c.code)]).filter((c): c is string => !!c)
// Every other barcode of a product, each with the SKU of its size.
const codeRows = (p: ProductInput) => [...p.codes.map(c => ({ ...c, sku: null as string | null })), ...p.variants.flatMap(v => v.codes.map(c => ({ ...c, sku: v.sku as string | null })))]

const columns = (p: ProductInput) => {
  const { packs: _k, codes: _b, photos: _p, tags: _t, categoryIds: _c, fields: _f, variants: _v, ...own } = p
  return own
}
const variantColumns = (v: ProductInput['variants'][number]) => ({ name: v.name, sku: v.sku, barcode: v.barcode, optionJson: JSON.stringify(v.options), price: v.price, compareAtPrice: v.compareAtPrice, costPrice: v.costPrice })

const samePacks = (a: Pack[], b: Pack[]) => a.length === b.length && a.every(x => b.some(y => y.name === x.name && y.size === x.size))
// Those asked for and the ones above them.
const wholeCategories = async (tx: Tx, ids: string[]) => (ids.length ? withAbove(await tx.collection.findMany({ select: { id: true, name: true, parentId: true } }), ids) : [])
async function saveLists(tx: Tx, productId: string, p: ProductInput) {
  await tx.productImage.deleteMany({ where: { productId } })
  if (p.photos.length) await tx.productImage.createMany({ data: p.photos.map((url, sortOrder) => ({ productId, url, sortOrder })) })
  await tx.productTag.deleteMany({ where: { productId } })
  if (p.tags.length) await tx.productTag.createMany({ data: p.tags.map(value => ({ productId, value })) })
  await tx.productBarcode.deleteMany({ where: { productId } })
  await tx.productPack.deleteMany({ where: { productId } })
  if (p.packs.length) await tx.productPack.createMany({ data: p.packs.map(k => ({ productId, ...k })) })
  const codes = codeRows(p)
  if (codes.length) {
    const sizes = new Map((await tx.productVariant.findMany({ where: { productId }, select: { id: true, sku: true } })).map(v => [v.sku, v.id]))
    await tx.productBarcode.createMany({ data: codes.map(c => ({ code: c.code, productId, variantId: c.sku === null ? null : sizes.get(c.sku)!, packName: c.pack })) })
  }
  // A product keeps its place in the categories it stays in.
  await tx.collectionProduct.deleteMany({ where: { productId, collectionId: { notIn: await wholeCategories(tx, p.categoryIds) } } })
  await addToCategories(tx, [productId], p.categoryIds)
  const definitions = await tx.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT', id: { in: p.fields.map(f => f.definitionId) } } })
  await tx.metafieldValue.deleteMany({ where: { ownerType: 'PRODUCT', ownerId: productId } })
  const values = p.fields.flatMap(f => { const d = definitions.find(x => x.id === f.definitionId); return d ? [{ definitionId: d.id, ownerType: 'PRODUCT', ownerId: productId, value: cleanFieldValue(d.type, d.name, f.value) }] : [] })
  if (values.length) await tx.metafieldValue.createMany({ data: values, skipDuplicates: true })
}
export async function addToCategories(tx: Tx, productIds: string[], asked: string[]) {
  if (!productIds.length || !asked.length) return 0
  const categoryIds = await wholeCategories(tx, asked)
  const found = await tx.collection.findMany({ where: { id: { in: categoryIds } }, select: { id: true } })
  if (found.length !== new Set(categoryIds).size) throw userError('categories.err.gone', 409)
  const last = new Map((await tx.collectionProduct.groupBy({ by: ['collectionId'], where: { collectionId: { in: categoryIds } }, _max: { sortOrder: true } })).map(r => [r.collectionId, r._max.sortOrder ?? -1]))
  return (await tx.collectionProduct.createMany({ data: found.flatMap(c => productIds.map((productId, i) => ({ collectionId: c.id, productId, sortOrder: (last.get(c.id) ?? -1) + 1 + i }))), skipDuplicates: true })).count
}

async function createIn(tx: Tx, p: ProductInput) {
  await assertCodesFree(tx, codesOf(p))
  // The web address column is required and unique; nothing in Erpello shows it.
  const base = slugify(p.name).slice(0, 180) || 'product'
  const slug = await tx.product.findUnique({ where: { slug: base }, select: { id: true } }) ? `${base}-${crypto.randomUUID().slice(0, 8)}` : base
  const product = await tx.product.create({ data: { ...columns(p), slug } })
  for (const v of p.variants) await tx.productVariant.create({ data: { productId: product.id, ...variantColumns(v) } })
  await saveLists(tx, product.id, p)
  return product
}
const TIMES = { timeout: 30_000 }
// `give`: fill in the SKUs left empty, and a barcode for each item without one if asked.
export type Give = { barcodes: boolean }
export const createProduct = (p: ProductInput, give?: Give) => db.$transaction(async tx => { await lockCodes(tx); return createIn(tx, give ? await fillCodes(tx, p, give.barcodes) : p) }, TIMES)

// `seen` is when the product was last saved as the person's page showed it: someone else's change is never lost.
export async function updateProduct(id: string, asked: ProductInput, seen: unknown, give?: Give) {
  const { product, changed, gone } = await db.$transaction(async tx => {
    await lockCodes(tx)
    const p = give ? await fillCodes(tx, asked, give.barcodes) : asked
    // Only what was never used can be counted in something else. Held whole then, so nobody uses it meanwhile.
    if ((await tx.product.findUnique({ where: { id }, select: { measure: true } }))?.measure !== p.measure) {
      await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "id" = ${id} FOR UPDATE`
      if ((await usedProducts(tx, [id])).size) throw userError('measure.err.used', 409)
    } else await holdProducts(tx, [id])
    const before = await tx.product.findUnique({ where: { id }, include: { variants: true, images: true, packs: true, codes: true } })
    if (!before) throw userError('products.err.gone', 404)
    if (before.updatedAt.toISOString() !== seen) throw userError('products.err.changed', 409)
    if (before.serials && !p.serials && await tx.serialNumber.count({ where: { productId: id, status: { in: ['ON_SHELF', 'AWAY'] } } })) throw userError('serials.err.inUse', 409)
    // Only codes this save changes are checked, so an old clash never blocks an unrelated edit.
    const had = new Set(codesOf(before))
    await assertCodesFree(tx, codesOf(p).filter(c => !had.has(c)), id)
    const old = new Map(before.variants.map(v => [v.id, v]))
    if (p.variants.some(v => v.id && !old.has(v.id))) throw userError('products.err.changed', 409)
    const skus = new Map(p.variants.map(v => [v.id, v.sku])), told = (rows: { code: string; pack: string | null; sku: string | null }[]) => rows.map(c => `${c.sku ?? ''} ${codesText([c])}`).sort().join('|')
    const sameCodes = told(codeRows(p)) === told(before.codes.map(c => ({ code: c.code, pack: c.packName, sku: c.variantId && (skus.get(c.variantId) ?? c.variantId) })))
    const removed = before.variants.filter(v => !p.variants.some(x => x.id === v.id))
    const used = await usedVariants(tx, removed.map(v => v.id)), kept = removed.find(v => used.has(v.id))
    if (kept) throw userError('products.err.variantUsed', 409, undefined, { name: kept.name })
    if (removed.length) await tx.productVariant.deleteMany({ where: { productId: id, id: { in: removed.map(v => v.id) } } })
    // Two sizes may swap codes. The database checks each row as it is saved, so changed codes are first set aside.
    for (const v of p.variants) {
      const was = v.id ? old.get(v.id) : undefined
      if (was && (was.sku !== v.sku || was.barcode !== v.barcode)) await tx.productVariant.update({ where: { id: was.id }, data: { sku: `~${was.id}`, barcode: null } })
    }
    const own = columns(p), product = await tx.product.update({ where: { id }, data: own })
    for (const v of p.variants) {
      const data = variantColumns(v), was = v.id ? old.get(v.id) : undefined
      if (!was) await tx.productVariant.create({ data: { productId: id, ...data } })
      else if (Object.entries(data).some(([k, value]) => was[k as keyof typeof was] !== value)) await tx.productVariant.update({ where: { id: was.id }, data })
    }
    await saveLists(tx, id, p)
    return { product, changed: [...Object.keys(own).filter(k => own[k as keyof typeof own] !== before[k as keyof typeof before]), ...(samePacks(p.packs, before.packs) ? [] : ['packs']), ...(sameCodes ? [] : ['barcodes'])], gone: before.images.map(i => i.url).filter(url => !p.photos.includes(url)) }
  }, TIMES)
  dropPhotos(gone)
  return { product, changed }
}
// A photo's file goes once no product shows it (a copy of a product shows the same files).
function dropPhotos(paths: string[]) {
  if (!paths.length) return
  runInBackground((async () => {
    const kept = new Set((await db.productImage.findMany({ where: { url: { in: paths } }, select: { url: true } })).map(i => i.url))
    for (const path of paths) if (!kept.has(path)) await removeFile(path)
  })().catch(error => console.error('[products] could not remove a photo file', error)))
}

// Deletes what was never used; anything with history stays, and is given back by name.
export async function deleteProducts(ids: string[]) {
  const result = await db.$transaction(async tx => {
    await holdProducts(tx, ids)
    const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true, images: { select: { url: true } } } })
    const used = await usedProducts(tx, products.map(p => p.id))
    const deleted = products.filter(p => !used.has(p.id))
    if (deleted.length) await tx.product.deleteMany({ where: { id: { in: deleted.map(p => p.id) } } })
    return { deleted, kept: products.filter(p => used.has(p.id)) }
  }, TIMES)
  dropPhotos(result.deleted.flatMap(p => p.images.map(i => i.url)))
  return result
}

// A copy starts as a draft, with new SKUs and no barcodes.
export async function duplicateProduct(id: string, nameOf: (name: string) => string) {
  return db.$transaction(async tx => {
    await lockCodes(tx)
    const s = await tx.product.findUnique({ where: { id }, include: { variants: { orderBy: { id: 'asc' } }, images: { orderBy: { sortOrder: 'asc' } }, packs: true, tags: true, collections: true, metafields: true } })
    if (!s) throw userError('products.err.gone', 404)
    const tag = `COPY-${crypto.randomUUID().slice(0, 6).toUpperCase()}`, sku = (from: string) => `${from.slice(0, 105)}-${tag}`
    return createIn(tx, readProduct({
      ...s, name: nameOf(s.name.slice(0, 180)), sku: sku(s.sku), barcode: null, status: 'DRAFT', photos: s.images.map(i => i.url), tags: s.tags.map(t => t.value), categoryIds: s.collections.map(c => c.collectionId), fields: s.metafields,
      variants: s.variants.map(v => ({ ...v, id: null, sku: sku(v.sku), barcode: null, options: parseOptionJson(v.optionJson) })),
    }))
  }, TIMES)
}
