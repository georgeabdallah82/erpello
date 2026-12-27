import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runAsCompany } from '@/lib/company/current'
import { historyOf } from '@/lib/history'
import * as prisma from '@/lib/prisma'
import { twoCompanies } from './setup'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db)
const world = twoCompanies(async () => {})
describe('what happened to a record', () => {
  it('is the record’s own and what belongs to it, newest first; repeats are one line; another company’s stays there', async () => {
    const own = { entity: 'SalesOrder', id: 'same-id' }, about = [own, { entity: 'SalesDelivery', id: 'd1', href: '/admin/deliveries/d1' }]
    await runAsCompany(world.a, async () => {
      const { id: who } = await db.user.create({ data: { name: 'Teller', email: 'teller@history.example', role: 'SUPPORT' } }); let at = +new Date('2026-01-01')
      const log = (action: string, entity: string, entityId: string, metadata: string | null = null) => db.auditLog.create({ data: { actorId: who, action, entity, entityId, metadataJson: metadata, createdAt: new Date(at += 1000) } })
      await log('sales_order.created', own.entity, own.id, '{"number":"SO-1"}'); await log('delivery.sent', 'SalesDelivery', 'd1', '{"number":"DN-1"}'); await log('delivery.sent', 'SalesDelivery', 'd2', '{"number":"DN-2"}'); await log('sales_order.held', own.entity, own.id); await log('sales_order.held', own.entity, own.id, 'not json'); await log('sales_order.ended', own.entity, own.id, '{"reason":" Too many "}')
      const { told, more } = await historyOf(about); assert.equal(more, false)
      assert.deepEqual(told.map(h => [h.action, h.who, h.number, h.href, h.reason, h.times]), [['sales_order.ended', 'Teller', null, null, 'Too many', 1], ['sales_order.held', 'Teller', null, null, null, 2], ['delivery.sent', 'Teller', 'DN-1', '/admin/deliveries/d1', null, 1], ['sales_order.created', 'Teller', null, null, null, 1]])
      const short = await historyOf(about, 2); assert.deepEqual([short.told.length, short.more], [2, true])
    })
    await runAsCompany(world.b, async () => { assert.deepEqual(await historyOf(about), { told: [], more: false }) })
  })
})
