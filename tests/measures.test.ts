import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { messagesFor, translator } from '@/lib/i18n'
import { addUp, measureOf, per, qty, qtyWords, sumText } from '@/lib/measures'
import { packText, worth } from '@/lib/packs'
import { readProduct } from '@/lib/product-input'
import { goodsTotal, readLines } from '@/lib/purchase-orders'
import { reorderList } from '@/lib/reorder'
import { readItem, readQuantity } from '@/lib/stock'
import { UserError } from '@/lib/user-error'

const en = translator(messagesFor('en')), ar = translator(messagesFor('ar')), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
describe('kilos, litres and metres', () => {
  it('are kept in thousandths and written as people write them', () => {
    assert.deepEqual([qty(en, 1500, 'KG'), qty(en, 1, 'L'), qty(en, -250, 'M'), qty(en, 12, 'PIECE'), qty(en, 0, 'KG')], ['1.5\u00a0kg', '0.001\u00a0L', '-0.25\u00a0m', '12', '0\u00a0kg']); assert.equal(qty(ar, 1500, 'KG'), '1.5\u00a0كغ')
    assert.equal(qtyWords(en, 12, null), '12 pieces'); assert.deepEqual([per(en, 'KG'), per(en, 'PIECE')], ['per kg', '']); assert.equal(measureOf('stone'), 'PIECE')
  })
  it('never add up with pieces', () => {
    const s = addUp([{ n: 12, measure: 'PIECE' }, { n: 2500, measure: 'KG' }, { n: 1000, measure: 'KG' }, { n: 500, measure: 'L' }])
    assert.equal(sumText(en, s), '12 + 3.5\u00a0kg + 0.5\u00a0L'); assert.equal(sumText(en, s, true), '12 pieces, 3.5\u00a0kg, 0.5\u00a0L'); assert.equal(sumText(en, addUp([])), '0'); assert.equal(sumText(en, addUp([{ n: 1_234_500, measure: 'KG' }])), '1,234.5\u00a0kg')
  })
  it('are worth their part of the price of one, to the nearest cent', () => {
    assert.deepEqual([worth(1500, 999, 'KG'), worth(1, 499, 'KG'), worth(1, 500, 'KG'), worth(3, 999, 'PIECE'), worth(900_000_000, 1_000_000, 'KG')], [1499, 0, 1, 2997, 900_000_000_000])
  })
  it('are read as whole thousandths, with more room than pieces', () => {
    assert.equal(readQuantity(500_000_000, 1, 'KG'), 500_000_000); assert.throws(() => readQuantity(500_000_000), key('stock.err.quantity')); assert.throws(() => readQuantity(1.5, 1, 'KG'), key('stock.err.quantity')); assert.throws(() => readQuantity(900_000_001, 1, 'KG'), key('stock.err.quantity'))
    assert.equal(readItem({ productId: 'p', variantId: null }).measure, 'PIECE', 'a page that says nothing means pieces')
  })
  it('are ordered by the kilo or by the sack', () => {
    const of = (more: object) => readLines([{ productId: 'p', variantId: null, measure: 'KG', ...more }])
    const [loose] = of({ quantity: 2500, unitCost: 333 }); assert.equal(goodsTotal([loose]), 833)
    const [sack] = of({ quantity: 3, unitCost: 1999, pack: { name: 'Sack', size: 12_500 } }); assert.deepEqual([sack.quantity, sack.total, sack.unitCost], [37_500, 5997, 160])
    assert.equal(packText(30_000, { packName: 'Sack', packSize: 12_500, measure: 'KG' }, en), '2 \u00d7 Sack (12.5\u00a0kg) + 5\u00a0kg')
    assert.throws(() => of({ quantity: 1, unitCost: 1_000_000_000, pack: { name: 'Pinch', size: 2 } }), key('purchases.err.cost'))
  })
  it('a pack of a weighed product can be a tonne; of pieces, 100,000', () => {
    const p = (measure: string, size: number) => readProduct({ name: 'X', sku: 'X', basePrice: 1, status: 'ACTIVE', measure, packs: [{ name: 'Bag', size }] })
    assert.equal(p('KG', 1_000_000).packs[0].size, 1_000_000); assert.throws(() => p('PIECE', 1_000_000), key('packs.err.size')); assert.equal(readProduct({ name: 'X', sku: 'X', basePrice: 1, status: 'ACTIVE' }).measure, 'PIECE')
  })
  it('are reordered in whole kilos', () => {
    const [r] = reorderList([{ productId: 'p', variantId: null, name: 'p', size: null, sku: 'p', supplier: null, free: 400, coming: 0, low: 5000, sold: 3100, cost: null, measure: 'KG' }], 30); assert.equal(r.suggested % 1000, 0); assert.ok(r.suggested >= 4601)
  })
})
