import { EXEMPT, VAT } from '@/lib/lists'
import { MAX_CODES, type ItemCode } from '@/lib/item-codes'
import { MAX_CENTS } from '@/lib/money'
import { inUnits, measureOf, scaleOf, type Measure } from '@/lib/measures'
import { MAX_PACKS, MAX_PACK_SIZE, MAX_PACK_WEIGHT, type Pack } from '@/lib/packs'
import { userError } from '@/lib/user-error'
import { optionKey, type Option } from '@/lib/variant-plan'

// Reads what the product page sent. The page always sends the whole product, so what is missing is empty, not "keep".
// Every wrong value is refused with its own message; nothing is quietly turned into a zero.
export const PRODUCT_STATUSES = ['ACTIVE', 'DRAFT', 'ARCHIVED'] as const
export type ProductStatus = typeof PRODUCT_STATUSES[number]
export const WEIGHT_UNITS = ['kg', 'g', 'lb', 'oz'] as const
export const MAX_VARIANTS = 100, MAX_PHOTOS = 20, MAX_OPTIONS = 3
export const PHOTO_PATH = /^products\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/

// `suffix`: what its SKU ends in when Erpello makes it.
export type VariantInput = { id: string | null; name: string; sku: string; suffix?: string; barcode: string | null; codes: ItemCode[]; options: Option; price: number | null; compareAtPrice: number | null; costPrice: number | null }
export type ProductInput = {
  measure: Measure; name: string; sku: string; barcode: string | null; codes: ItemCode[]; description: string | null; brand: string | null; vendor: string | null; productType: string | null
  basePrice: number; compareAtPrice: number | null; costPrice: number | null; status: ProductStatus
  weight: number | null; weightUnit: string | null; taxId: string | null; trackInventory: boolean; serials: boolean; continueSellingWhenOutOfStock: boolean; requiresShipping: boolean
  photos: string[]; tags: string[]; categoryIds: string[]; fields: { definitionId: string; value: string }[]; variants: VariantInput[]; packs: Pack[]
}

const text = (value: unknown, max: number) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '').trim().slice(0, max)
const optional = (value: unknown, max: number) => text(value, max) || null
const list = (value: unknown) => (Array.isArray(value) ? value : [])
const unique = (values: string[]) => [...new Set(values.filter(Boolean))]
export function readCents(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_CENTS) throw userError('products.err.price')
  return value
}
// A crossed-out price must be higher than the price it sits next to. 0 means there is none.
function compareAt(value: unknown, price: number): number | null {
  const cents = readCents(value) || null
  if (cents && cents <= price) throw userError('products.err.compare')
  return cents
}

const readCodes = (value: unknown) => list(value).map((c: any): ItemCode => {
  const code = text(c?.code, 120)
  if (!code) throw userError('codes.err.empty')
  return { code, pack: optional(c?.pack, 40)?.replace(/\s+/g, ' ') ?? null }
})

// `mayGive`: an empty SKU is left empty, for fillCodes (lib/next-codes.ts) to fill in.
export function readProduct(raw: unknown, mayGive = false): ProductInput {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const name = text(b.name, 200), sku = text(b.sku, 120), basePrice = readCents(b.basePrice)
  if (!name) throw userError('products.err.name')
  if (!sku && !mayGive) throw userError('products.err.sku')
  if (basePrice === null) throw userError('products.err.price')
  if (!PRODUCT_STATUSES.includes(b.status as ProductStatus)) throw userError('error.invalid')
  const weight = b.weight === null || b.weight === undefined || b.weight === '' ? null : Number(b.weight)
  if (weight !== null && !(weight >= 0 && weight < 1_000_000)) throw userError('products.err.weight')
  const photos = unique(list(b.photos).map(String))
  if (photos.length > MAX_PHOTOS || photos.some(p => !PHOTO_PATH.test(p))) throw userError('products.err.photos', 400, undefined, { max: MAX_PHOTOS })
  if (list(b.variants).length > MAX_VARIANTS) throw userError('products.err.tooManyVariants', 400, undefined, { max: MAX_VARIANTS })
  const variants = list(b.variants).map((v: any): VariantInput => {
    const options = Object.fromEntries(Object.entries(v?.options && typeof v.options === 'object' ? v.options : {}).slice(0, MAX_OPTIONS + 1).map(([k, value]) => [text(k, 60), text(value, 80)]).filter(([k, value]) => k && value))
    const price = readCents(v?.price), variantName = Object.values(options).join(' / ')
    if (!variantName || Object.keys(options).length > MAX_OPTIONS) throw userError('products.err.options')
    if (!text(v?.sku, 120) && !mayGive) throw userError('products.err.variantSku', 400, undefined, { name: variantName })
    return { id: optional(v?.id, 64), name: variantName, sku: text(v.sku, 120), ...(mayGive ? { suffix: text(v.suffix, 60) } : {}), barcode: optional(v.barcode, 120), codes: readCodes(v.codes), options, price, compareAtPrice: compareAt(v.compareAtPrice, price ?? basePrice), costPrice: readCents(v.costPrice) }
  })
  // Every size and colour answers the same questions, and no two give the same answers.
  if (new Set(variants.map(v => Object.keys(v.options).sort().join('|'))).size > 1 || new Set(variants.map(v => optionKey(v.options).toLowerCase())).size < variants.length) throw userError('products.err.options')
  const barcode = optional(b.barcode, 120)
  if (list(b.packs).length > MAX_PACKS) throw userError('packs.err.tooMany', 400, undefined, { max: MAX_PACKS })
  const measure = measureOf(b.measure), most = scaleOf(measure) === 1 ? MAX_PACK_SIZE : MAX_PACK_WEIGHT
  const packs = list(b.packs).map((p: any): Pack => {
    const packName = text(p?.name, 40).replace(/\s+/g, ' '), size = p?.size
    if (!packName) throw userError('packs.err.name')
    if (!Number.isInteger(size) || size < 2 || size > most) throw userError('packs.err.size', 400, undefined, { name: packName, min: inUnits(2, measure), max: inUnits(most, measure) })
    return { name: packName, size }
  }).sort((a, b) => a.size - b.size)
  if (new Set(packs.map(p => p.name.toLowerCase())).size < packs.length) throw userError('packs.err.twice')
  // One code, one item: a scan must never find two things. An item's own barcode may equal its own SKU.
  const seen = new Set<string>()
  for (const item of [{ sku, barcode }, ...variants]) for (const code of unique([item.sku, item.barcode ?? ''])) {
    if (seen.has(code)) throw userError('products.err.codeTwice', 400, undefined, { code })
    seen.add(code)
  }
  // Besides those, each code is written once: on the piece or on a pack, never on both.
  const codes = readCodes(b.codes), more = [...codes, ...variants.flatMap(v => v.codes)]
  if (more.length > MAX_CODES) throw userError('codes.err.tooMany', 400, undefined, { max: MAX_CODES })
  if (variants.length && codes.length) throw userError('codes.err.size', 400, undefined, { code: codes[0].code })
  for (const c of more) {
    if (seen.has(c.code)) throw userError('products.err.codeTwice', 400, undefined, { code: c.code })
    seen.add(c.code)
    if (!c.pack) continue
    const pack = packs.find(p => p.name.toLowerCase() === c.pack!.toLowerCase())
    if (!pack) throw userError('codes.err.pack', 400, undefined, { name: c.pack, code: c.code })
    c.pack = pack.name
  }
  // One number for each piece, so only for what is counted in pieces and kept in stock.
  if (b.serials === true && (measure !== 'PIECE' || b.trackInventory === false)) throw userError('serials.err.kind')
  return {
    measure, name, sku, barcode, codes, description: optional(b.description, 20_000), brand: optional(b.brand, 160), vendor: optional(b.vendor, 160), productType: optional(b.productType, 160),
    basePrice, compareAtPrice: compareAt(b.compareAtPrice, basePrice), costPrice: readCents(b.costPrice), status: b.status as ProductStatus,
    weight, weightUnit: weight === null ? null : WEIGHT_UNITS.find(u => u === b.weightUnit) ?? 'kg',
    // Empty: the company's VAT. `taxable`: as the source said it, yes or no.
    taxId: b.taxId === undefined ? (b.taxable === false ? EXEMPT : null) : b.taxId === VAT ? null : optional(b.taxId, 64), trackInventory: b.trackInventory !== false, serials: b.serials === true, continueSellingWhenOutOfStock: b.continueSellingWhenOutOfStock === true, requiresShipping: b.requiresShipping !== false,
    photos, tags: unique(list(b.tags).map(t => text(t, 80))).slice(0, 100), categoryIds: unique(list(b.categoryIds).map(c => text(c, 64))).slice(0, 200),
    fields: list(b.fields).slice(0, 200).map((f: any) => ({ definitionId: text(f?.definitionId, 64), value: text(f?.value, 2000) })).filter(f => f.definitionId && f.value), variants, packs,
  }
}
