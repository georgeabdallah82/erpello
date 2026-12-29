import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { Translate } from '@/lib/i18n'
import { INSIDE, categoryTree, deepest } from '@/lib/category-tree'
import { holdProducts } from '@/lib/costs'
import { codesFor, codesText, type ItemCode } from '@/lib/item-codes'
import { measureOf } from '@/lib/measures'
import { db } from '@/lib/prisma'
import { lockCodes } from '@/lib/products'
import { usedProducts } from '@/lib/product-usage'
import type { ProductInput } from '@/lib/product-input'
import { COLUMNS, NEW_CATEGORY, fold, optionsText, planImport, readSheet, type Catalog, type Options, type Plan, type Sheet } from '@/lib/product-sheet'
import { slugify } from '@/lib/slug'
import type { Table } from '@/lib/table-file'
import { VAT, taxName } from '@/lib/lists'
import { taxesIn } from '@/lib/lists-server'
import { userError } from '@/lib/user-error'
import { parseOptionJson } from '@/lib/variant-plan'
import { buildXlsx, type Cell } from '@/lib/xlsx'

// Products > Import and export, on the database. lib/product-sheet.ts decides what a file does; this saves it.
type Tx = Prisma.TransactionClient
export const MAX_ROWS = 2000, MAX_EXPORT = 10_000
const loadFields = (tx: Tx) => tx.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT' }, select: { id: true, name: true, type: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
const FULL = { images: { select: { url: true }, orderBy: { sortOrder: 'asc' } }, tags: { select: { value: true } }, collections: { select: { collectionId: true } }, metafields: { select: { definitionId: true, value: true } }, variants: { orderBy: { id: 'asc' } }, packs: { select: { name: true } }, codes: { select: { code: true, variantId: true, packName: true }, orderBy: { code: 'asc' } } } satisfies Prisma.ProductInclude

async function loadCatalog(tx: Tx, sheet: Sheet, fields: Catalog['fields']): Promise<Catalog> {
  const values = sheet.rows.map(r => r.values), text = (list: unknown[]) => [...new Set(list.map(x => String(x ?? '')).filter(Boolean))]
  const skus = text(values.flatMap(v => [v.sku, v.variantOf])), codes = text(values.flatMap(v => [v.sku, v.barcode, ...((v.codes as ItemCode[] | undefined) ?? []).map(c => c.code)]))
  const match = { OR: [{ sku: { in: codes } }, { barcode: { in: codes } }] }
  const products = await tx.product.findMany({ where: { OR: [{ sku: { in: skus } }, { variants: { some: { sku: { in: skus } } } }] }, include: FULL })
  const own = await tx.product.findMany({ where: match, select: { id: true, name: true, sku: true, barcode: true } }), sizes = await tx.productVariant.findMany({ where: match, select: { productId: true, name: true, sku: true, barcode: true, product: { select: { name: true } } } })
  const more = await tx.productBarcode.findMany({ where: { code: { in: codes } }, select: { code: true, productId: true, product: { select: { name: true } }, variant: { select: { name: true } } } })
  const owner = (x: { sku: string; barcode: string | null }, productId: string, name: string) => [x.sku, x.barcode].flatMap(code => (code ? [{ code, productId, name }] : []))
  return { products: products.map(p => ({ ...p, measure: measureOf(p.measure) })), fields, categories: await tx.collection.findMany({ select: { id: true, name: true, parentId: true } }), taxes: await taxesIn(tx), owners: [...own.flatMap(p => owner(p, p.id, p.name)), ...sizes.flatMap(v => owner(v, v.productId, `${v.product.name} (${v.name})`)), ...more.map(c => ({ code: c.code, productId: c.productId, name: c.variant ? `${c.product.name} (${c.variant.name})` : c.product.name }))] }
}
// Everything the person was shown, and the state it was worked out from. Saving compares it, so what is saved is
// exactly what they saw.
const stampOf = (plan: Plan) => createHash('sha256').update(JSON.stringify([plan.entries, plan.newCategories, plan.saves.map(s => [s.before?.updatedAt ?? null, s.next])])).digest('hex')

async function makePlan(tx: Tx, table: Table, options: Options) {
  if (table.rows.length > MAX_ROWS) throw userError('import.err.rows', 413, undefined, { count: table.rows.length, max: MAX_ROWS })
  const fields = await loadFields(tx), sheet = readSheet(table, fields), plan = planImport(sheet, await loadCatalog(tx, sheet, fields), options)
  // Something already used stays counted in what it is.
  const other = plan.saves.filter(s => s.before && s.before.measure !== s.next.measure), used = await usedProducts(tx, other.map(s => s.before!.id))
  for (const { before } of other) if (used.has(before!.id)) for (const e of plan.entries) if (e.sku === before!.sku) Object.assign(e, { action: 'problem', changes: [], problems: [{ key: 'measure.err.used' }] })
  return { sheet, plan, stamp: stampOf(plan) }
}
export const previewImport = (table: Table, options: Options) => makePlan(db, table, options)

const chunks = <T,>(list: T[], size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
// The file has no packs: a product keeps the ones it has.
const own = ({ packs: _k, codes: _b, photos: _p, tags: _t, categoryIds: _c, fields: _f, variants: _v, ...columns }: ProductInput) => columns
const newId = () => crypto.randomUUID()

// All or nothing, in a few large steps: one by one, a long file takes minutes over the internet.
export async function applyImport(table: Table, options: Options, stamp: unknown) {
  return db.$transaction(async tx => {
    await lockCodes(tx)
    const { plan, stamp: now } = await makePlan(tx, table, options)
    if (plan.entries.some(e => e.problems.length)) throw userError('import.err.problems', 422)
    if (now !== stamp) throw userError('import.err.moved', 409)
    if (!plan.saves.length) throw userError('import.err.nothing')

    const other = plan.saves.flatMap(s => (s.before && s.before.measure !== s.next.measure ? [s.before.id] : []))
    if (other.length) {
      await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(other)}::jsonb)) ORDER BY "id" FOR UPDATE`
      if ((await usedProducts(tx, other)).size) throw userError('import.err.moved', 409)
    }
    await holdProducts(tx, plan.saves.flatMap(s => s.before?.id ?? []))
    const made = new Map<string, string>(), last = await tx.collection.aggregate({ _max: { sortOrder: true } })
    const paths = plan.newCategories.length ? new Map(categoryTree(await tx.collection.findMany({ select: { id: true, name: true, parentId: true } })).map(c => [fold(c.path), c.id])) : new Map<string, string>()
    // Each comes after the one it is inside.
    if (plan.newCategories.length) await tx.collection.createMany({ data: plan.newCategories.map((path, i) => { const id = newId(), parts = path.split(INSIDE), name = parts.pop()!, up = fold(parts.join(INSIDE)), parentId = up ? paths.get(up) ?? made.get(`${NEW_CATEGORY}${up}`)! : null; made.set(`${NEW_CATEGORY}${fold(path)}`, id); return { id, name, parentId, tillHidden: !!parentId, slug: `${slugify(name).slice(0, 80) || 'category'}-${id.slice(0, 8)}`, sortOrder: (last._max.sortOrder ?? -1) + 1 + i } }) })

    const saves = plan.saves.map(s => ({ ...s, id: s.before?.id ?? newId(), categoryIds: s.next.categoryIds.map(c => made.get(c) ?? c) })), old = saves.filter(s => s.before)
    for (const part of chunks(saves.filter(s => !s.before))) await tx.product.createMany({ data: part.map(s => ({ id: s.id, slug: `${slugify(s.next.name).slice(0, 180) || 'product'}-${s.id.slice(0, 8)}`, ...own(s.next) })) })

    const variants = saves.flatMap(s => s.next.variants.map(({ options, ...v }) => ({ ...v, id: v.id ?? newId(), productId: s.id, optionJson: JSON.stringify(options), was: s.before?.variants.find(x => x.id === v.id) })))
    // Two items may swap barcodes. The database checks each row as it is saved, so changed ones are first set aside.
    const moved = old.filter(s => s.before!.barcode && s.before!.barcode !== s.next.barcode).map(s => s.id), movedSizes = variants.filter(v => v.was?.barcode && v.was.barcode !== v.barcode).map(v => v.id)
    if (moved.length) await tx.product.updateMany({ where: { id: { in: moved } }, data: { barcode: null } })
    if (movedSizes.length) await tx.productVariant.updateMany({ where: { id: { in: movedSizes } }, data: { barcode: null } })
    for (const part of chunks(old)) await tx.$executeRaw`UPDATE "Product" p SET measure = x.measure, name = x.name, barcode = x.barcode, description = x.description, brand = x.brand, vendor = x.vendor, "productType" = x."productType", "basePrice" = x."basePrice", "compareAtPrice" = x."compareAtPrice", "costPrice" = x."costPrice", status = x.status::"ProductStatus",
      weight = x.weight, "weightUnit" = x."weightUnit", "taxId" = x."taxId", "trackInventory" = x."trackInventory", "continueSellingWhenOutOfStock" = x."continueSellingWhenOutOfStock", "requiresShipping" = x."requiresShipping", "updatedAt" = ${new Date()}
      FROM jsonb_to_recordset(${JSON.stringify(part.map(s => ({ id: s.id, ...own(s.next) })))}::jsonb) AS x(id text, measure text, name text, barcode text, description text, brand text, vendor text, "productType" text, "basePrice" int, "compareAtPrice" int, "costPrice" int, status text, weight float8, "weightUnit" text, "taxId" text, "trackInventory" bool, "continueSellingWhenOutOfStock" bool, "requiresShipping" bool) WHERE p.id = x.id`
    for (const part of chunks(variants.filter(v => !v.was))) await tx.productVariant.createMany({ data: part.map(({ was: _w, codes: _b, ...v }) => v) })
    const changed = variants.filter(({ was: w, ...v }) => w && (w.name !== v.name || w.barcode !== v.barcode || w.price !== v.price || w.compareAtPrice !== v.compareAtPrice || w.costPrice !== v.costPrice || w.optionJson !== v.optionJson))
    for (const part of chunks(changed)) await tx.$executeRaw`UPDATE "ProductVariant" v SET name = x.name, barcode = x.barcode, "optionJson" = x."optionJson", price = x.price, "compareAtPrice" = x."compareAtPrice", "costPrice" = x."costPrice" FROM jsonb_to_recordset(${JSON.stringify(part.map(({ was: _w, ...v }) => v))}::jsonb) AS x(id text, name text, barcode text, "optionJson" text, price int, "compareAtPrice" int, "costPrice" int) WHERE v.id = x.id`

    const oldIds = old.map(s => s.id)
    // All of them away first: two products may swap one.
    if (oldIds.length) await tx.productBarcode.deleteMany({ where: { productId: { in: oldIds } } })
    const barcodes = [...saves.flatMap(s => s.next.codes.map(c => ({ code: c.code, productId: s.id, variantId: null as string | null, packName: c.pack }))), ...variants.flatMap(v => v.codes.map(c => ({ code: c.code, productId: v.productId, variantId: v.id as string | null, packName: c.pack })))]
    for (const data of chunks(barcodes, 2000)) await tx.productBarcode.createMany({ data })
    if (oldIds.length) { await tx.productTag.deleteMany({ where: { productId: { in: oldIds } } }); await tx.metafieldValue.deleteMany({ where: { ownerType: 'PRODUCT', ownerId: { in: oldIds } } }) }
    for (const data of chunks(saves.flatMap(s => s.next.tags.map(value => ({ productId: s.id, value }))), 2000)) await tx.productTag.createMany({ data })
    for (const data of chunks(saves.flatMap(s => s.next.fields.map(f => ({ ...f, ownerType: 'PRODUCT', ownerId: s.id }))), 2000)) await tx.metafieldValue.createMany({ data })
    // A product keeps its place in the categories it stays in.
    const had = (s: typeof saves[number]) => s.before?.collections.map(c => c.collectionId) ?? []
    const left = old.flatMap(s => had(s).filter(c => !s.categoryIds.includes(c)).map(collectionId => ({ collectionId, productId: s.id }))), joined = saves.flatMap(s => s.categoryIds.filter(c => !had(s).includes(c)).map(collectionId => ({ collectionId, productId: s.id })))
    if (left.length) await tx.$executeRaw`DELETE FROM "CollectionProduct" c USING jsonb_to_recordset(${JSON.stringify(left)}::jsonb) AS x("collectionId" text, "productId" text) WHERE c."collectionId" = x."collectionId" AND c."productId" = x."productId"`
    if (joined.length) {
      const places = new Map((await tx.collectionProduct.groupBy({ by: ['collectionId'], where: { collectionId: { in: [...new Set(joined.map(j => j.collectionId))] } }, _max: { sortOrder: true } })).map(r => [r.collectionId, r._max.sortOrder ?? -1]))
      for (const data of chunks(joined.map(j => { const sortOrder = (places.get(j.collectionId) ?? -1) + 1; places.set(j.collectionId, sortOrder); return { ...j, sortOrder } }), 2000)) await tx.collectionProduct.createMany({ data })
    }
    return { added: saves.length - old.length, changed: old.length, categories: made.size }
  }, { timeout: 60_000 })
}

// One row for each product and one under it for each of its sizes, in columns the import reads back.
export async function exportProducts(where: Prisma.ProductWhereInput | null, t: Translate) {
  const fields = await loadFields(db)
  const products = where ? await db.product.findMany({ where, take: MAX_EXPORT + 1, orderBy: [{ name: 'asc' }, { id: 'asc' }], include: { ...FULL, } }) : [], tree = categoryTree(await db.collection.findMany({ select: { id: true, name: true, parentId: true } })), pathOf = new Map(tree.map(c => [c.id, c.path]))
  if (products.length > MAX_EXPORT) throw userError('import.err.exportRows', 400, undefined, { max: MAX_EXPORT })
  const taxNames = new Map((await taxesIn(db)).map(x => [x.id, taxName(t, x)]))
  const amount = (cents: number | null) => (cents === null ? null : cents / 100), yesNo = (v: boolean) => t(v ? 'common.yes' : 'common.no')
  const row = (cells: Partial<Record<typeof COLUMNS[number]['key'], Cell>>, values: Map<string, string> = new Map()): Cell[] => [...COLUMNS.map(c => cells[c.key]), ...fields.map(f => { const v = values.get(f.id); return v === undefined ? null : f.type === 'boolean' ? yesNo(v === 'true') : v })]
  const rows = products.flatMap(p => [
    row({
      sku: p.sku, name: p.name, basePrice: amount(p.basePrice), compareAtPrice: amount(p.compareAtPrice), costPrice: amount(p.costPrice), barcode: p.barcode, codes: codesText(codesFor(p.codes, null)), status: t(`products.status.${p.status}`), categories: deepest(tree, p.collections.map(c => c.collectionId)).map(c => pathOf.get(c)).join(' | '), tags: p.tags.map(x => x.value).join(' | '),
      brand: p.brand, vendor: p.vendor, productType: p.productType, description: p.description, taxId: taxNames.get(p.taxId ?? VAT), trackInventory: yesNo(p.trackInventory), measure: t(`measure.name.${measureOf(p.measure)}`), continueSellingWhenOutOfStock: yesNo(p.continueSellingWhenOutOfStock), requiresShipping: yesNo(p.requiresShipping), weight: p.weight, weightUnit: p.weightUnit,
    }, new Map(p.metafields.map(m => [m.definitionId, m.value]))),
    ...p.variants.map(v => row({ sku: v.sku, variantOf: p.sku, name: p.name, options: optionsText(parseOptionJson(v.optionJson)), basePrice: amount(v.price), compareAtPrice: amount(v.compareAtPrice), costPrice: amount(v.costPrice), barcode: v.barcode, codes: codesText(codesFor(p.codes, v.id)) })),
  ])
  const file = await buildXlsx([{ name: t('page.products'), rows: [[...COLUMNS.map(c => t(c.label)), ...fields.map(f => t('import.col.field', { name: f.name }))], ...rows], widths: [...COLUMNS.map(c => c.width), ...fields.map(() => 18)], textColumns: COLUMNS.flatMap((c, i) => (c.kind === 'code' || c.kind === 'codes' ? [i] : [])) }])
  return { file, count: products.length }
}
