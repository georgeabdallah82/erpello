import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { fakeGateway, type FakeGateway } from '../../scripts/lib/fake-gateway'
import { admin, twoCompanies } from './setup'
import { GET as logo } from '@/app/api/link/[token]/logo/route'
import { GET as cameBack } from '@/app/api/link/[token]/paid/route'
import { POST as answer } from '@/app/api/link/[token]/route'
import { POST as message } from '@/app/api/pay/areeba/[token]/route'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { linkToken, signLink, throughLink } from '@/lib/company/link'
import { control } from '@/lib/control/db'
import { gatewaySettings, saveGateway } from '@/lib/gateway-server'
import { changeLink, linkOf, linkPage, type Shared } from '@/lib/links-server'
import { settlePayment, settleWaiting, triesOn } from '@/lib/online-payments'
import { deliveryPage, orderPage, saveDriver, saveOrder, sendDelivery } from '@/lib/orders-server'
import { addDays } from '@/lib/payables'
import * as prisma from '@/lib/prisma'
import { createInvoice, invoicePage, owedBy, receivePayment, voidInvoice } from '@/lib/receivables-server'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone', ref = () => crypto.randomUUID(), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
// The same record numbers in both companies.
const world = twoCompanies(async () => {
  await db.storeLocation.create({ data: { id: 'shop', name: 'shop', handle: 'shop', isDefault: true } })
  await db.customer.create({ data: { id: 'same', name: 'Same', code: 'S-1' } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
let bank: FakeGateway, made = 0
before(async () => { bank = await fakeGateway({ SHOP1: 'right-password', TESTSHOP: 'right-password', OTHER: 'right-password' }); process.env.AREEBA_URL = bank.url })
after(() => bank.close())
const customer = async () => (await db.customer.create({ data: { name: `Linked ${++made}`, code: `L-${made}` } })).id
const invoice = async (customerId: string, amount: number) => (await createInvoice(ME, { clientRef: ref(), customerId, issuedOn: await companyToday(), lines: [{ description: 'Work', quantity: 1, unitPrice: amount }], total: amount })).invoice
const tokenOf = async (kind: Shared, id: string) => (await linkOf(kind, id)).path.slice(3)
const at = (token: string) => ({ params: Promise.resolve({ token }) })
const post = async (token: string, body: object) => { const res = await answer(new Request('http://localhost/x?lang=en', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.0.0.${++made % 250}` } }), at(token)); return { status: res.status, data: await res.json() as Record<string, any> } }
const see = (token: string, back = '') => throughLink(token, ['invoice', 'quote', 'driver'], to => linkPage(to, back))
const settings = (more: object = {}) => saveGateway({ merchantId: 'SHOP1', merchantName: 'A shop', password: 'right-password', active: true, ...more })
const pay = async (token: string) => { const { status, data } = await post(token, { action: 'pay' }); assert.equal(status, 200, JSON.stringify(data)); return [...bank.orders.keys()].at(-1)! }
const take = (r: string, cents?: number) => { const o = bank.orders.get(r)!; o.status = 'CAPTURED'; o.captured = cents === undefined ? o.amount : cents / 100 }
const back = (token: string, r: string) => cameBack(new Request(`http://localhost/x?ref=${r}`), at(token))
const owed = async (c: string) => { const { owed: n, ahead } = await owedBy(db, c); return n - ahead }

describe('private links', () => {
  it('opens one record of the company it was signed for, until it is turned off or replaced', inA(async () => {
    const c = await customer(), i = await invoice(c, 5000), other = await invoice(c, 700), first = await tokenOf('invoice', i.id), page = await see(first)
    assert.ok(page?.kind === 'invoice' && page.x.invoice.id === i.id && page.company.id === 1)
    await changeLink('invoice', i.id, 'off'); assert.equal(await see(first), null); assert.equal((await post(first, { action: 'pay' })).status, 404)
    await changeLink('invoice', i.id, 'on'); assert.ok(await see(first))
    await changeLink('invoice', i.id, 'renew'); assert.equal(await see(first), null, 'the old link is dead'); assert.ok(await see(await tokenOf('invoice', i.id))); assert.ok(await see(await tokenOf('invoice', other.id)), 'and no other link is')
    await assert.rejects(changeLink('invoice', i.id, 'open'), key('error.invalid')); await assert.rejects(changeLink('invoice', 'none', 'off'), key('link.err.gone')); await assert.rejects(linkOf('quote', i.id), key('link.err.gone'))
    // Voided invoices keep their history, and their link can still be turned off.
    await voidInvoice(ME, i.id, 'wrong one'); const voided = await see(await tokenOf('invoice', i.id)); assert.ok(voided?.kind === 'invoice' && voided.x.invoice.voidedAt); await changeLink('invoice', i.id, 'off')
  }))
  it('never reaches another company, whatever is changed in it', async () => {
    const [a, b] = await Promise.all([world.a, world.b].map(w => runAsCompany(w, async () => { await db.customerInvoice.create({ data: { id: 'twin', number: 'INV-TWIN', userId: 'same', currency: 'USD', total: 1000, issuedOn: new Date(), dueOn: new Date(), notes: w.name } }); return tokenOf('invoice', 'twin') })))
    assert.notEqual(a, b)
    // Signed in to B, A's link still shows A's record, and B's shows B's: the link decides, nothing else.
    for (const [token, name] of [[a, world.a.name], [b, world.b.name]]) for (const where of [world.a, world.b]) { const page = await runAsCompany(where, () => see(token)); assert.ok(page?.kind === 'invoice'); assert.equal(page.x.invoice.notes, name) }
    // A record that is only A's, asked for with B's signature.
    const only = await runAsCompany(world.a, async () => (await invoice(await customer(), 900)).id)
    assert.equal(await see(signLink(world.b.id, { kind: 'invoice', id: only, version: 0 })), null)
    assert.equal(await see(a.slice(0, -32) + b.slice(-32)), null); assert.equal(await see(signLink('co_none', { kind: 'invoice', id: only, version: 0 })), null)
    // A closed company, or one that no longer has Selling, has no links.
    for (const [change, undo] of [[`status = 'suspended'`, `status = 'active'`], [`modules = '{stock}'`, `modules = '{stock,buying,selling,till,accounting}'`]]) { await control(`UPDATE company SET ${change} WHERE id = $1`, [world.b.id]); assert.equal(await see(b), null); await control(`UPDATE company SET ${undo} WHERE id = $1`, [world.b.id]) }
    assert.ok(await see(b)); assert.equal((await logo(new Request('http://localhost/x'), at('made-up'))).status, 404)
  })
  it('lets a customer answer the quote they saw, once', inA(async () => {
    const c = await customer(), today = await companyToday(), quote = async (more: object = {}) => (await saveOrder(ME, 'QUOTE', { clientRef: ref(), customerId: c, lines: [{ description: 'Paint', quantity: 2, unitPrice: 1500 }], total: 3000, ...more })).order
    const q = await quote(), token = await tokenOf('quote', q.id), say = (action: string, more: object = {}) => post(token, { action, version: q.version, by: 'Nadia H', ...more })
    assert.equal((await say('accept', { by: ' ' })).status, 400); assert.equal((await say('accept', { version: q.version + 1 })).status, 409, 'changed since'); assert.equal((await say('pay')).status, 400); assert.equal((await say('arrived')).status, 400)
    assert.equal((await say('accept')).status, 200); assert.equal((await say('accept')).status, 200, 'pressed twice'); assert.equal((await say('decline')).status, 409)
    const done = (await orderPage('QUOTE', q.id))!.order; assert.deepEqual([done.status, done.answeredBy, done.endedById], ['ACCEPTED', 'Nadia H', null]); assert.equal(await db.salesOrder.count({ where: { quoteId: q.id } }), 1)
    const made = (await db.salesOrder.findUniqueOrThrow({ where: { quoteId: q.id } })); assert.deepEqual([made.status, made.answeredBy, made.createdById], ['DRAFT', null, null], 'staff still confirm it')
    await changeLink('quote', q.id, 'off'); assert.equal(await see(token), null, 'an answered quote’s link can be turned off'); await assert.rejects(linkOf('quote', made.id), key('link.err.gone'), 'an order has none')
    const no = await quote(); assert.equal((await post(await tokenOf('quote', no.id), { action: 'decline', version: no.version, by: 'Nadia H', reason: 'too dear' })).status, 200); const gone = (await orderPage('QUOTE', no.id))!.order; assert.deepEqual([gone.status, gone.endReason, gone.answeredBy], ['DECLINED', 'too dear', 'Nadia H'])
    const old = await quote({ wantedOn: today }); await db.salesOrder.update({ where: { id: old.id }, data: { orderedOn: new Date(addDays(today, -9)), wantedOn: new Date(addDays(today, -2)) } })
    assert.equal((await post(await tokenOf('quote', old.id), { action: 'accept', version: old.version, by: 'Nadia H' })).status, 409, 'its last day has passed')
  }))
  it('shows a driver only what they carry, and what they took is no payment yet', inA(async () => {
    const c = await customer(), one = await saveDriver(null, { name: 'One' }), two = await saveDriver(null, { name: 'Two' })
    const out = async (driverId: string) => { const { order } = await saveOrder(ME, 'ORDER', { clientRef: ref(), customerId: c, confirm: true, lines: [{ description: 'Chairs', quantity: 3, unitPrice: 2000 }], total: 6000 }), [l] = (await orderPage('ORDER', order.id))!.lines; return (await sendDelivery(ME, { orderId: order.id, clientRef: ref(), driverId, lines: [{ id: l.id, quantity: 3 }] })).delivery }
    const a = await out(one.id), b = await out(one.id), others = await out(two.id), token = await tokenOf('driver', one.id), page = await see(token)
    assert.ok(page?.kind === 'driver'); assert.deepEqual(page.rows.map(r => [r.id, r.total, r.lines.length]), [[a.id, 6000, 1], [b.id, 6000, 1]])
    for (const body of [{ action: 'arrived', id: others.id }, { action: 'back', id: others.id, reason: 'closed' }]) assert.equal((await post(token, body)).status, 404, 'another driver’s')
    assert.equal((await post(token, { action: 'arrived', id: a.id, cash: -5 })).status, 400); assert.equal((await post(token, { action: 'arrived', id: a.id, cash: 6000 })).status, 200); assert.equal((await post(token, { action: 'arrived', id: a.id, cash: 6000 })).status, 200, 'pressed twice')
    const done = (await deliveryPage(a.id))!; assert.deepEqual([done.status, done.driverCash, done.doneById], ['DELIVERED', 6000, null]); assert.equal(await owed(c), 6000, 'the customer owes it until staff receive the money')
    assert.equal((await post(token, { action: 'back', id: b.id, reason: 'shop closed' })).status, 200); assert.equal((await deliveryPage(b.id))!.problem, 'shop closed')
    const after = await see(token); assert.ok(after?.kind === 'driver' && !after.rows.length)
    await saveDriver(one.id, { name: 'One', active: false }); assert.equal(await see(token), null, 'a driver who left')
  }))
})

describe('paying an invoice by card', () => {
  it('saves only details the gateway accepts, encrypted, for this company alone', inA(async () => {
    const i = await invoice(await customer(), 1000), token = await tokenOf('invoice', i.id)
    assert.equal((await post(token, { action: 'pay' })).data.error, 'Paying by card isn’t available right now.'.replaceAll('’', '’'))
    await assert.rejects(settings({ password: 'wrong' }), key('gateway.err.refused')); await assert.rejects(settings({ password: '' }), key('gateway.err.password')); await assert.rejects(settings({ merchantId: '../x' }), key('gateway.err.merchant')); assert.equal(await db.paymentGateway.count(), 0)
    await settings({ secret: 'gateway-secret' }); const row = await db.paymentGateway.findUniqueOrThrow({ where: { id: 1 } }); assert.doesNotMatch(JSON.stringify(row), /right-password|gateway-secret/)
    assert.doesNotMatch(JSON.stringify(await gatewaySettings()), /right-password|gateway-secret|v1\./)
    await settings({ password: '', merchantName: 'New name' }); assert.equal((await db.paymentGateway.findUniqueOrThrow({ where: { id: 1 } })).merchantName, 'New name')
    // The other company's own copy of the row would not open there.
    await runAsCompany(world.b, async () => { await db.paymentGateway.create({ data: { ...row } }); await assert.rejects(settings({ password: '' }), /cannot be opened/); await db.paymentGateway.delete({ where: { id: 1 } }) })
    await assert.rejects(admin(`INSERT INTO "PaymentGateway" ("id", "merchantId", "merchantName", "password") VALUES (2, 'x', 'x', 'x')`, world.a.databaseUrl))
  }))
  it('one receipt for one payment, however often we are told, and the books agree', inA(async () => {
    const c = await customer(), i = await invoice(c, 12_345), token = await tokenOf('invoice', i.id), card = async () => { await syncBooks(); return (await balances()).filter(a => ['card', 'receivable'].includes(a.systemKey!)).map(a => [a.systemKey!, a.debit - a.credit] as const) }, before = new Map(await card())
    const r = await pay(token), o = bank.orders.get(r)!; assert.deepEqual([o.amount, o.currency], [123.45, 'USD']); assert.match(o.back, new RegExp(`/api/link/${token}/paid\\?ref=${r}$`))
    const early = await back(token, r); assert.equal(early.headers.get('location'), `/l/${token}?ref=${r}`); assert.equal(await owed(c), 12_345, 'coming back proves nothing')
    take(r); const url = new URL(o.notify!), hook = url.pathname.split('/').pop()!, tell = (secret: string, id: unknown = r, t = hook) => message(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ order: { id } }), headers: { 'x-notification-secret': secret } }), at(t)).then(x => x.status)
    assert.deepEqual([await tell('guess'), await tell(''), await tell('gateway-secret', r, token)], [401, 401, 401]); assert.equal(await owed(c), 12_345)
    assert.deepEqual(await Promise.all([tell('gateway-secret'), back(token, r).then(x => x.status), tell('gateway-secret'), tell('gateway-secret', { id: r })]), [200, 303, 200, 200]); await settleWaiting()
    const x = (await invoicePage(i.id))!; assert.deepEqual([x.status, x.paid, x.payments.length], ['PAID', 12_345, 1]); assert.deepEqual([x.payments[0].method, x.payments[0].reference, x.payments[0].actorId], ['CARD', r, null])
    const now = await card(); assert.deepEqual(Object.fromEntries(now.map(([key, n]) => [key, n - (before.get(key) ?? 0)])), { card: 12_345, receivable: -12_345 }, 'the card money goes up, and what is owed goes down'); assert.equal((await syncBooks()).entries, 0)
    assert.equal((await post(token, { action: 'pay' })).data.code, 'ALREADY_PAID'); const page = await see(token, r); assert.ok(page?.kind === 'invoice' && page.tried?.status === 'paid')
    await assert.rejects(db.$executeRaw`UPDATE "InvoicePayment" SET "status" = 'failed', "entryId" = NULL WHERE "gatewayRef" = ${r}`, /stays paid/)
  }))
  it('records nothing for any other amount, a refusal or silence, and finds late payments itself', inA(async () => {
    const c = await customer(), i = await invoice(c, 8000), token = await tokenOf('invoice', i.id), state = async (r: string) => (await triesOn(i.id)).find(p => p.gatewayRef === r)!.status
    const less = await pay(token); take(less, 7999); await back(token, less); assert.equal(await state(less), 'review'); const refused = await pay(token); bank.orders.get(refused)!.status = 'FAILED'; await back(token, refused); assert.equal(await state(refused), 'failed'); assert.equal(await owed(c), 8000)
    // A second card in the same page went through after the first was refused.
    take(refused); assert.equal((await settlePayment(refused, 'staff', i.id))!.status, 'paid'); assert.equal(await owed(c), 0)
    const late = await invoice(c, 300), t2 = await tokenOf('invoice', late.id), r = await pay(t2); bank.down = true; const missed = await settleWaiting(); assert.ok(missed.missed >= 1); const shown = await see(t2); assert.ok(shown?.kind === 'invoice', 'the invoice shows while the gateway is down'); assert.equal((await post(t2, { action: 'pay' })).status, 502); bank.down = false
    assert.equal(await db.invoicePayment.count({ where: { invoiceId: late.id, status: 'pending' } }), 1, 'the try that never opened is over')
    take(r); await settleWaiting(); assert.equal((await invoicePage(late.id))!.status, 'PAID', 'by the night’s work')
    // Never opened, and three days old.
    const old = await invoice(c, 400), r3 = await pay(await tokenOf('invoice', old.id)); await db.invoicePayment.update({ where: { gatewayRef: r3 }, data: { createdAt: new Date(Date.now() - 4 * 86_400_000) } }); await settleWaiting(); assert.equal((await triesOn(old.id))[0].status, 'failed')
    assert.equal(await settlePayment(r3, 'back', i.id), null, 'a payment of another invoice'); assert.equal(await settlePayment('INVPAY-%', 'message'), null); assert.equal(await settlePayment({ not: '' }, 'message'), null)
  }))
  it('keeps money that came after the invoice was paid or voided as the customer’s', inA(async () => {
    const c = await customer(), i = await invoice(c, 1000), token = await tokenOf('invoice', i.id), r = await pay(token)
    await receivePayment(ME, { clientRef: ref(), customerId: c, invoiceId: i.id, method: 'CASH', amount: 1000 }); take(r); await back(token, r); assert.equal(await owed(c), -1000, 'paid ahead')
    const d = await customer(), v = await invoice(d, 2000), t2 = await tokenOf('invoice', v.id), r2 = await pay(t2); await voidInvoice(ME, v.id, 'wrong one'); take(r2)
    // Money is recorded even when the link was turned off meanwhile.
    await changeLink('invoice', v.id, 'off'); await back(t2, r2); assert.equal(await owed(d), -2000); assert.equal((await db.customerAccountEntry.findFirstOrThrow({ where: { userId: d, type: 'PAYMENT' } })).invoiceId, null)
    await new Promise(done => setTimeout(done, 200)); assert.match((await db.auditLog.findFirstOrThrow({ where: { action: 'online.paid', entityId: v.id } })).metadataJson!, /"ahead":2000,"voided":true/)
  }))
  it('a test account records no money, and a payment is asked of the account it was made with', inA(async () => {
    const c = await customer(), i = await invoice(c, 600), token = await tokenOf('invoice', i.id), real = await pay(token)
    await settings({ merchantId: 'TESTSHOP' }); const page = await see(token); assert.ok(page?.kind === 'invoice' && page.cards?.test)
    const r = await pay(token); take(r); await back(token, r); assert.equal((await triesOn(i.id))[0].status, 'test'); assert.equal(await owed(c), 600)
    take(real); await back(token, real); assert.equal(await owed(c), 600); await assert.rejects(settlePayment(real, 'staff', i.id), key('pay.err.other'))
    await settings(); await settlePayment(real, 'staff', i.id); assert.equal(await owed(c), 0)
    await settings({ active: false }); const off = await see(token); assert.ok(off?.kind === 'invoice' && !off.cards)
  }))
  it('B’s gateway, messages and links never touch A’s payments', async () => {
    const mine = await runAsCompany(world.a, async () => { await settings(); const c = await customer(), i = await invoice(c, 700), token = await tokenOf('invoice', i.id); return { c, i, token, r: await pay(token) } }); take(mine.r)
    await runAsCompany(world.b, async () => {
      await settings({ merchantId: 'OTHER', secret: 'b-secret' }); assert.equal(await settlePayment(mine.r, 'message'), null)
      const hook = await linkToken({ kind: 'gateway', id: 'areeba', version: 0 }), tell = (secret: string) => message(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ order: { id: mine.r } }), headers: { 'x-notification-secret': secret } }), at(hook)); assert.equal((await tell('gateway-secret')).status, 401); assert.equal((await tell('b-secret')).status, 200)
      await back(await tokenOf('invoice', 'twin'), mine.r); await assert.rejects(changeLink('invoice', mine.i.id, 'renew'), key('link.err.gone')); await settleWaiting()
    })
    await runAsCompany(world.a, async () => { assert.equal(await owed(mine.c), 700); await back(mine.token, mine.r); assert.equal(await owed(mine.c), 0) })
  })
})
