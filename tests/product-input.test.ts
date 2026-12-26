import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { gtinCheckDigit, gtinTypo } from '@/lib/barcode-codes'
import { cleanFieldValue } from '@/lib/custom-fields'
import { readProduct } from '@/lib/product-input'
import { UserError } from '@/lib/user-error'

const base = { name: 'Olive oil', sku: 'OIL', basePrice: 1250, status: 'ACTIVE' }
const size = (value: string, sku: string, more = {}) => ({ sku, options: { Size: value }, ...more })
const refuses = (body: object, key: string) => assert.throws(() => readProduct({ ...base, ...body }), (e: unknown) => e instanceof UserError && e.key === key, key)

describe('what the product page may send', () => {
  it('cleans what it takes', () => {
    const p = readProduct({ ...base, name: '  Olive oil ', barcode: '  ', tags: ['a', 'a', ' '], variants: [size('S', 'OIL-1', { barcode: ' 0123 ' })] })
    assert.equal(p.name, 'Olive oil'); assert.equal(p.barcode, null, 'a blank barcode is none, so blanks never clash')
    assert.deepEqual(p.tags, ['a']); assert.equal(p.variants[0].barcode, '0123'); assert.equal(p.variants[0].name, 'S'); assert.equal(p.variants[0].price, null)
    assert.equal(readProduct({ ...base, compareAtPrice: 0 }).compareAtPrice, null)
  })
  it('refuses a wrong price instead of making it zero', () => {
    for (const basePrice of [undefined, null, '', -1, 12.5, NaN, '1250', 100_000_001]) refuses({ basePrice }, 'products.err.price')
    refuses({ costPrice: -5 }, 'products.err.price')
    refuses({ compareAtPrice: 1250 }, 'products.err.compare')
    refuses({ variants: [size('S', 'OIL-1', { compareAtPrice: 1000 })] }, 'products.err.compare')
  })
  it('one code, one item: a scan never finds two', () => {
    refuses({ variants: [size('S', 'OIL')] }, 'products.err.codeTwice')
    refuses({ barcode: '99', variants: [size('S', 'OIL-1', { barcode: '99' })] }, 'products.err.codeTwice')
    refuses({ variants: [size('S', 'OIL-1'), size('M', 'OIL-2', { barcode: 'OIL-1' })] }, 'products.err.codeTwice')
    assert.equal(readProduct({ ...base, barcode: 'OIL' }).barcode, 'OIL')
  })
  it('every size answers the same questions, once', () => {
    refuses({ variants: [size('S', 'A'), size('s', 'B')] }, 'products.err.options')
    refuses({ variants: [size('S', 'A'), { sku: 'B', options: { Colour: 'Red' } }] }, 'products.err.options')
    refuses({ variants: [{ sku: 'B', options: {} }] }, 'products.err.options')
    refuses({ variants: [size('S', '')] }, 'products.err.variantSku')
    refuses({ variants: Array.from({ length: 101 }, (_, i) => size(`${i}`, `V${i}`)) }, 'products.err.tooManyVariants')
  })
  it('photos are only files this page stored, never an address', () => {
    const photo = 'products/123e4567-e89b-12d3-a456-426614174000.webp'
    assert.deepEqual(readProduct({ ...base, photos: [photo, photo] }).photos, [photo])
    for (const bad of ['https://x.example/a.png', '../products/a.png', `companies/other/${photo}`, photo.replace('webp', 'svg')]) refuses({ photos: [bad] }, 'products.err.photos')
  })
  it('a custom field takes only its own kind of value', () => {
    assert.equal(cleanFieldValue('date', 'Harvest', '2026-02-28'), '2026-02-28'); assert.equal(cleanFieldValue('number_decimal', 'Size', '1.5'), '1.5')
    for (const [type, value] of [['date', '2026-02-30'], ['date', 'soon'], ['number_decimal', 'x'], ['number_decimal', '1e9'], ['boolean', 'maybe']]) assert.throws(() => cleanFieldValue(type, 'F', value), UserError, `${type} ${value}`)
  })
  it('finds a mistyped barcode by its last digit', () => {
    assert.equal(gtinCheckDigit('400638133393'), 1); assert.ok(!gtinTypo('4006381333931')); assert.ok(gtinTypo('4006381333932')); assert.ok(!gtinTypo('MY-CODE')); assert.ok(!gtinTypo(''))
  })
})
