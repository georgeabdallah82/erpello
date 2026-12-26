import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { canEncode, code128Bars, code128Values } from '@/lib/code128'
import { LABEL_LAYOUTS, labelPages, moduleWidthMm } from '@/lib/labels'
import { tookFrom } from '@/lib/batches'

// Reads the symbols back, the way a scanner does.
function decode(values: number[]) {
  let set = values[0] === 105 ? 'C' : 'B', out = ''
  const body = values.slice(1, -1)
  for (const v of body) { if (v === 99 && set === 'B') set = 'C'; else if (v === 100 && set === 'C') set = 'B'; else out += set === 'C' ? String(v).padStart(2, '0') : String.fromCharCode(v + 32) }
  assert.equal(values.at(-1), values.slice(0, -1).reduce((sum, v, i) => sum + v * (i || 1), 0) % 103, 'check symbol')
  return out
}
describe('labels', () => {
  it('a barcode reads back as what it was made from', () => {
    for (const code of ['2000000000015', '6291041500213', 'OIL-2', 'A1234567', 'x', '12', '123', 'AB 12~', '036000291452']) assert.equal(decode(code128Values(code)), code)
    assert.deepEqual(code128Values('PJJ123C'), [104, 48, 42, 42, 17, 18, 19, 35, 55], 'the well-known example') 
  })
  it('refuses what a barcode can\'t hold', () => {
    for (const bad of ['', 'زيت', 'x'.repeat(41), 'a\nb']) assert.equal(canEncode(bad), false)
    assert.throws(() => code128Values('زيت'))
  })
  it('starts and ends with the quiet zone, and never overlaps', () => {
    const { bars, width } = code128Bars('2000000000015')
    assert.equal(bars[0][0], 10); assert.equal(bars.at(-1)![0] + bars.at(-1)![1] + 10, width); assert.ok(bars.every(([x, w], i) => !i || x > bars[i - 1][0] + bars[i - 1][1]) && bars.every(([, w]) => w >= 1 && w <= 4))
  })
  it('fills pages, sheets fit their paper, and a 13-digit code is readable on every size', () => {
    assert.deepEqual(labelPages(Array.from({ length: 50 }, (_, i) => i), 'a4_24').map(p => p.length), [24, 24, 2])
    for (const [key, l] of Object.entries(LABEL_LAYOUTS)) {
      if (l.paper === 'A4') { assert.ok(l.cols * l.w <= 210 && (l.perPage / l.cols) * l.h <= 297, key) }
      assert.ok(moduleWidthMm('2000000000015', key as keyof typeof LABEL_LAYOUTS) >= 0.25, key)
    }
  })
})
describe('batches', () => {
  it('what left each batch, by shelf', () => {
    const b = (id: string, inventoryId: string, quantity: number) => ({ id, inventoryId, lot: id, expiresOn: null, receivedOn: '2026-01-01', quantity })
    const took = tookFrom([b('a', 's1', 5), b('b', 's1', 5), b('c', 's2', 3)], [b('b', 's1', 3), b('c', 's2', 3)])
    assert.deepEqual([...took].map(([k, v]) => [k, v.map(x => [x.id, x.quantity])]), [['s1', [['a', 5], ['b', 2]]]])
  })
})
