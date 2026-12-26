import type { Prisma } from '@prisma/client'
import { PRODUCT_STATUSES } from '@/lib/product-input'

// The product list's search, category and status, shared with its export so the file holds what the list shows.
export type ProductQuery = { q?: string | null; status?: string | null; category?: string | null }
export function productFilter(query: ProductQuery) {
  const q = String(query.q ?? '').trim().slice(0, 120), has = { contains: q, mode: 'insensitive' as const }, status = PRODUCT_STATUSES.find(s => s === query.status), category = String(query.category ?? '').slice(0, 64)
  const where: Prisma.ProductWhereInput = {
    ...(q ? { OR: [{ name: has }, { sku: has }, { barcode: has }, { codes: { some: { code: has } } }, { brand: has }, { vendor: has }, { variants: { some: { OR: [{ sku: has }, { barcode: has }] } } }] } : {}),
    ...(category ? { collections: { some: { collectionId: category } } } : {}),
  }
  return { q, status, category, where, exact: { ...where, ...(status ? { status } : {}) } satisfies Prisma.ProductWhereInput }
}
