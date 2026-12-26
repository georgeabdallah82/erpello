import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { guardWrites } from './guard'
import { twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import { createCustomer, customerList, customerSheet, deleteAddress, deleteCustomer, importCustomers, loadCustomer, readAddress, readCustomer, saveAddress, updateCustomer } from '@/lib/customers'
import { messagesFor, translator } from '@/lib/i18n'
import { createPriceList, deletePriceList, importList, listItems, listOf, listSheet, pricesFor, readPriceList, removeListPrice, setListPrice, updatePriceList, whatTheyPay } from '@/lib/price-lists'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, deleteProducts, updateProduct } from '@/lib/products'
import { readTable } from '@/lib/table-file'
import { UserError } from '@/lib/user-error'

const db = guardWrites(prisma.db), ME = 'someone', ALL = { groups: true, lists: true }, BOX = { name: 'Box', size: 12 }
const world = twoCompanies(async () => { await db.companyProfile.upsert({ where: { id: 1 }, create: { id: 1, name: 'X' }, update: {} }) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k, forbidden = /FORBIDDEN/
const read = (raw: object) => readCustomer(raw, 'LB'), add = async (raw: object, may = ALL, anyway = false) => createCustomer(read(raw), may, anyway), groupsOf = async (id: string) => (await loadCustomer(id))!.groups.map(g => g.tag.value)
const file = (...lines: string[]) => readTable(new TextEncoder().encode(lines.join('\n'))), found = async (q: string) => (await customerList({ q, page: 1, size: 50 })).rows.map(r => r.name)
const input = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', packs: [BOX], ...more })
const make = async (sku: string, more: object = {}) => ({ productId: (await createProduct(input(sku, more))).id, variantId: null as string | null })
const list = async (name: string, discountPercent = 0, groupId = '') => (await createPriceList(ME, readPriceList({ name, discountPercent, groupId }))).id

describe('customers', () => {
  it('get a number of their own, unique whatever the capitals, and are found by phone however it is typed', inA(async () => {
    const a = await add({ name: ' Abou  Ali ', phone: '03/123 456', email: 'ali@x.example' }), b = await add({ name: 'Rita', code: 'vip-1', phone: '+961 70 555 111' }); assert.match(a.code, /^C-\d{5}$/); assert.equal(a.name, 'Abou Ali'); assert.equal(b.code, 'vip-1')
    await assert.rejects(add({ name: 'X', code: 'VIP-1' }), key('customers.err.code')); await assert.rejects(add({ name: ' ' }), key('customers.err.name')); await assert.rejects(add({ name: 'X', email: 'no' }), key('suppliers.err.email'))
    for (const q of ['03123456', '+961 3 123456', '3 123 456', 'abou', 'ali@x', a.code.toLowerCase()]) assert.deepEqual(await found(q), ['Abou Ali'], q)
    // A number someone typed is stepped over.
    const next = `C-${String(Number(a.code.slice(2)) + 1).padStart(5, '0')}`; await add({ name: 'Typed', code: next }); assert.notEqual((await add({ name: 'After' })).code, next)
    const many = await Promise.all(['q', 'w', 'e', 'r'].map(n => add({ name: n }))); assert.equal(new Set(many.map(c => c.code)).size, 4)
  }))
  it('the same phone or email is asked about once, not refused', inA(async () => {
    const a = await add({ name: 'Twin', phone: '71 222 333', email: 'twin@x.example' }); await assert.rejects(add({ name: 'Twin 2', phone: '00961 71222333' }), (e: unknown) => key('customers.err.same')(e) && (e as UserError).code === 'SAME'); await assert.rejects(add({ name: 'T', email: 'TWIN@x.example' }), key('customers.err.same'))
    const b = await add({ name: 'Twin 2', phone: '71222333' }, ALL, true); await updateCustomer(b.id, read({ name: 'Twin B', phone: '71222333' }), ALL); await updateCustomer(a.id, read({ name: 'Twin A', phone: '71 222 333', email: 'twin@x.example' }), ALL)
    await assert.rejects(updateCustomer(b.id, read({ name: 'Twin B', phone: '71222333', email: 'twin@x.example' }), ALL), key('customers.err.same')); await add({ name: 'No phone' }); await add({ name: 'No phone either' })
  }))
  it('groups are one by name; groups and lists need their own permission, and an unchanged one does not', inA(async () => {
    const a = await add({ name: 'G1', groups: ['Restaurants', ' restaurants ', 'Hotels'] }), l = await list('Perm list'); assert.deepEqual(await groupsOf(a.id), ['Hotels', 'Restaurants']); const b = await add({ name: 'G2', groups: ['HOTELS'] }); assert.deepEqual(await groupsOf(b.id), ['Hotels'])
    const none = { groups: false, lists: false }; await assert.rejects(add({ name: 'X', groups: ['Hotels'] }, none), forbidden); await assert.rejects(add({ name: 'X', priceListId: l }, none), forbidden); await assert.rejects(updateCustomer(a.id, read({ name: 'G1' }), none), forbidden); assert.deepEqual(await groupsOf(a.id), ['Hotels', 'Restaurants'])
    assert.deepEqual((await updateCustomer(a.id, read({ name: 'G1 new', groups: ['restaurants', 'hotels'] }), none)).changed, ['name']); assert.deepEqual((await updateCustomer(a.id, read({ name: 'G1 new', groups: ['Hotels'] }), ALL)).changed, ['groups']); assert.deepEqual(await groupsOf(a.id), ['Hotels'])
    await assert.rejects(add({ name: 'X', priceListId: 'gone' }), key('lists.err.gone')); await assert.rejects(add({ name: 'X', groups: Array.from({ length: 21 }, (_, i) => `g${i}`) }), key('customers.err.groups'))
  }))
  it('always one usual address while there are any', inA(async () => {
    const c = await add({ name: 'Addr' }), put = (id: string, raw: object) => saveAddress(c.id, id, readAddress(raw, 'LB')), usual = async () => (await db.address.findMany({ where: { customerId: c.id, isDefault: true } })).map(a => a.line1); assert.throws(() => readAddress({ line1: 'x' }, 'LB'), key('customers.err.address'))
    const one = (await put('', { line1: 'One', city: 'Beirut' })).address; await put('', { line1: 'Two', city: 'Zahle' }); assert.deepEqual(await usual(), ['One']); const three = (await put('', { line1: 'Three', city: 'Tyre', isDefault: true })).address; assert.deepEqual(await usual(), ['Three'])
    await put(three.id, { line1: 'Three', city: 'Tyre' }); assert.deepEqual(await usual(), ['Three'], 'it stays until another one is'); await deleteAddress(c.id, three.id); assert.deepEqual(await usual(), ['One']); const other = await add({ name: 'Addr 2' })
    await assert.rejects(saveAddress(other.id, one.id, readAddress({ line1: 'X', city: 'Y' }, 'LB')), key('customers.err.addressGone')); await assert.rejects(deleteAddress(other.id, one.id), key('customers.err.addressGone'))
    await Promise.all([1, 2, 3].map(n => put('', { line1: `R${n}`, city: 'Z', isDefault: true }))); assert.equal((await usual()).length, 1)
  }))
  it('one with history is turned off, never deleted', inA(async () => {
    const a = await add({ name: 'Free', groups: ['Hotels'] }), b = await add({ name: 'Used' }); await saveAddress(a.id, '', readAddress({ line1: 'x', city: 'y' }, 'LB')); await deleteCustomer(a.id); assert.equal(await loadCustomer(a.id), null); await assert.rejects(deleteCustomer(a.id), key('customers.err.gone'))
    await db.customerAccountEntry.create({ data: { userId: b.id, type: 'CHARGE', amount: 100, currency: 'USD' } }); await assert.rejects(deleteCustomer(b.id), key('customers.err.used')); await updateCustomer(b.id, read({ name: 'Used', active: false }), ALL); assert.deepEqual((await customerList({ q: 'Used', off: true, page: 1, size: 9 })).rows.map(r => r.name), ['Used'])
  }))
})
describe('price lists', () => {
  it('their own list first, then their group\'s, and none that is off', inA(async () => {
    const u = await make('L1'), g = await add({ name: 'P1', groups: ['Wholesale'] }), group = (await db.customerTag.findFirstOrThrow({ where: { value: 'Wholesale' } })).id, byGroup = await list('Wholesale', 10, group), own = await list('Special', 25), pays = async () => { const p = await whatTheyPay(g.id, u); return [p.list, p.prices[0].price, p.prices[1].price] }
    assert.deepEqual(await pays(), ['Wholesale', 900, 10_800]); await updateCustomer(g.id, read({ name: 'P1', groups: ['Wholesale'], priceListId: own }), ALL); assert.deepEqual(await pays(), ['Special', 750, 9_000]); assert.equal((await listOf(g.id))!.own, true)
    await updatePriceList(own, readPriceList({ name: 'Special', discountPercent: 25, active: false })); assert.deepEqual(await pays(), ['Wholesale', 900, 10_800]); await updatePriceList(byGroup, readPriceList({ name: 'Wholesale', discountPercent: 10, groupId: group, active: false })); assert.deepEqual(await pays(), [null, 1000, 12_000])
    await updatePriceList(own, readPriceList({ name: 'Special', discountPercent: 25 })); assert.deepEqual(await deletePriceList(own), { name: 'Special', customers: 1, items: 0 }); assert.equal((await loadCustomer(g.id))!.priceListId, null); assert.equal(await pricesFor(null, [u.productId]), null)
    await assert.rejects(list('WHOLESALE'), key('lists.err.taken')); await assert.rejects(list('YY', 1, 'gone'), key('customers.err.group')); for (const bad of [-1, 91, 1.234]) assert.throws(() => readPriceList({ name: 'xx', discountPercent: bad }), key('lists.err.percent')); assert.throws(() => readPriceList({ name: 'x' }), key('lists.err.name')); await assert.rejects(updatePriceList('gone', readPriceList({ name: 'xx' })), key('lists.err.gone'))
  }))
  it('a price for a piece, a box or a size; a box that changed is no longer used', inA(async () => {
    const l = await list('Items', 10), u = await make('I1'), c = await add({ name: 'P2', priceListId: l }), pays = async () => (await whatTheyPay(c.id, u)).prices.map(p => p.price), save = async (more: object) => updateProduct(u.productId, input('I1', more), (await db.product.findUniqueOrThrow({ where: { id: u.productId } })).updatedAt.toISOString())
    await setListPrice(l, { ...u, price: 800 }); assert.deepEqual(await pays(), [800, 9_600]); assert.equal((await setListPrice(l, { ...u, pack: 'Box', price: 9000 })).added, 1); assert.deepEqual(await pays(), [800, 9_000]); assert.deepEqual((await setListPrice(l, { ...u, price: 810 })).changes, [{ item: 'I1', from: 800, to: 810 }])
    await save({ packs: [{ name: 'Box', size: 6 }] }); assert.deepEqual(await pays(), [810, 4_860]); const { rows } = await listItems(l, { q: 'i1', page: 1, size: 9 }); assert.deepEqual(rows.map(r => [r.packSize, r.current, r.own, r.cost]), [[null, true, 1000, 400], [12, false, 1000, 400]])
    for (const bad of [0, 1.5, null]) await assert.rejects(setListPrice(l, { ...u, price: bad }), key('lists.err.price')); await assert.rejects(setListPrice(l, { ...u, pack: 'Drum', price: 1 }), key('packs.err.gone')); await assert.rejects(setListPrice('gone', { ...u, price: 1 }), key('lists.err.gone'))
    await assert.rejects(removeListPrice(await list('Else'), rows[0].id), key('asks.err.gone')); await removeListPrice(l, rows[0].id); assert.deepEqual(await pays(), [900, 5_400])
    await deleteProducts([u.productId]); assert.equal(await db.priceListItem.count({ where: { priceListId: l } }), 0, 'being on a list doesn\'t keep a product')
  }))
  it('out to Excel and back changes nothing, in either language; new prices come in', inA(async () => {
    const l = await list('Sheet'), u = await make('S1', { barcode: 's-code' }); await make('S2'); await setListPrice(l, { ...u, price: 850 }); await setListPrice(l, { ...u, pack: 'Box', price: 9900 })
    for (const locale of ['en', 'ar'] as const) { const t = await readTable(await listSheet({ id: l }, translator(messagesFor(locale)))), mine = t.rows.filter(r => /^S[12]$/.test(r.cells[0])).map(r => [r.cells[0], r.cells[4] ?? '', r.cells[5], r.cells[6] ?? '']); assert.deepEqual(mine, [['S1', '', '10', '8.5'], ['S1', 'Box', '120', '99'], ['S2', '', '10', '']]); assert.deepEqual((({ added, changed, same }) => [added, changed, same])((await importList(l, t)).done!), [0, 0, 2]) }
    assert.deepEqual((({ added, changed }) => [added, changed])((await importList(l, await file('Barcode,SKU,Price on the list', 's-code,,8.40', ',S2,7'))).done!), [1, 1]); assert.deepEqual((await importList(l, await file('SKU,Price on the list', 'S1,1', 'NO,2'))).problems.map(p => [p.line, p.key]), [[3, 'asks.err.item']]); await assert.rejects(importList(l, await file('SKU,Price', 'S1,1')), key('lists.err.columns'))
  }))
})
describe('customers from a spreadsheet', () => {
  it('adds new ones and changes those with a number; empty cells change nothing', inA(async () => {
    const old = await add({ name: 'Old name', code: 'F-1', phone: '76 100 100', groups: ['Hotels'], notes: 'keep' })
    const { done, problems } = await importCustomers(await file('Customer number,Name,Phone,Groups,Town,Address,Documents in,In use', 'f-1,New name,,,Jbeil,Port road,,', 'Z-9,From before,76 200 200,"Bakeries, hotels",Saida,Souk,العربية,no', ',Fresh,76 300 300,,,,,', ',Fresh two,,,,,,'), ALL); assert.deepEqual([problems, done], [[], { added: 3, changed: 1, same: 0 }])
    const c = (await loadCustomer(old.id))!; assert.deepEqual([c.name, c.phone, c.notes, c.addresses[0].line1, c.groups.length], ['New name', '76 100 100', 'keep', 'Port road', 1]); const z = (await customerList({ q: 'z-9', page: 1, size: 9 })).rows[0]; assert.deepEqual([z.language, z.active, z.groups.map(g => g.tag.value), z.addresses[0].city], ['ar', false, ['Bakeries', 'Hotels'], 'Saida']); assert.match((await customerList({ q: 'Fresh two', page: 1, size: 9 })).rows[0].code, /^C-\d{5}$/)
    for (const locale of ['en', 'ar'] as const) { const { file, count } = await customerSheet({ q: '' }, translator(messagesFor(locale))); assert.deepEqual((await importCustomers(await readTable(file), ALL)).done, { added: 0, changed: 0, same: count }) }
  }))
  it('one wrong row stops the file, and each is named', inA(async () => {
    const before = await db.customer.count(), own = await add({ name: 'Has phone', phone: '78 111 111' }), { done, problems } = await importCustomers(await file('Name,Customer number,Phone,Email,Documents in,In use,Address', 'Good,,,,,,', ',,79 1,,,,', 'A,,,bad,,,', 'B,D-1,,,Klingon,,', 'C,D-2,,,,maybe,', 'D,D-2,,,,,', 'E,,78111111,,,,', 'F,,78 999 999,,,,', 'G,,+961 78999999,,,,', 'H,,,,,,Street only'), ALL)
    assert.equal(done, null); assert.deepEqual(problems.map(p => [p.line, p.key.slice(14)]), [[3, 'name'], [4, 'email'], [5, 'language'], [6, 'yesNo'], [7, 'codeTwice'], [8, 'already'], [10, 'phoneTwice'], [11, 'address']]); assert.deepEqual(problems.find(p => p.line === 8)!.vars, { name: 'Has phone', code: own.code }); assert.equal(await db.customer.count(), before + 1)
    await assert.rejects(importCustomers(await file('Phone', '1'), ALL), key('customers.err.columns')); await assert.rejects(importCustomers(await file('Name,Groups', 'X,Hotels'), { groups: false, lists: false }), forbidden)
    const twice = await Promise.allSettled([1, 2].map(async () => importCustomers(await file('Name,Phone', 'Once,81 444 444'), ALL))); assert.equal(await db.customer.count({ where: { name: 'Once' } }), 1); assert.ok(twice.every(r => r.status === 'fulfilled'))
  }))
})
describe('company B and the customers of company A', () => {
  it('can neither see, change, price nor download them', async () => {
    const a = await runAsCompany(world.a, async () => { const l = await list('Secret', 50), u = await make('ISO'), c = await add({ name: 'Secret customer', code: 'ISO-1', phone: '70 000 111', priceListId: l, groups: ['Secret group'] }), address = (await saveAddress(c.id, '', readAddress({ line1: 'x', city: 'y' }, 'LB'))).address.id; await setListPrice(l, { ...u, price: 5 }); return { l, u, c: c.id, address, item: (await db.priceListItem.findFirstOrThrow({ where: { priceListId: l } })).id } })
    await runAsCompany(world.b, async () => {
      assert.equal((await customerList({ q: '', page: 1, size: 9 })).total, 0); assert.equal(await loadCustomer(a.c), null); assert.equal(await listOf(a.c), null); assert.equal(await db.customerTag.count(), 0); assert.equal((await customerSheet({ q: '' }, translator(messagesFor('en')))).count, 0)
      for (const [work, error] of [[() => updateCustomer(a.c, read({ name: 'X' }), ALL), 'customers.err.gone'], [() => deleteCustomer(a.c), 'customers.err.gone'], [() => saveAddress(a.c, a.address, readAddress({ line1: 'x', city: 'y' }, 'LB')), 'customers.err.gone'], [() => deleteAddress(a.c, a.address), 'customers.err.gone'], [() => whatTheyPay(a.c, a.u), 'customers.err.gone'], [() => updatePriceList(a.l, readPriceList({ name: 'XX' })), 'lists.err.gone'], [() => deletePriceList(a.l), 'lists.err.gone'], [() => setListPrice(a.l, { ...a.u, price: 1 }), 'lists.err.gone'], [() => removeListPrice(a.l, a.item), 'lists.err.gone'], [() => add({ name: 'X', priceListId: a.l }), 'lists.err.gone']] as const) await assert.rejects(work, key(error), error)
      assert.equal((await add({ name: 'Mine', code: 'ISO-1', phone: '70 000 111' })).code, 'ISO-1', 'the same number and phone are free here')
    })
    await runAsCompany(world.a, async () => assert.equal((await loadCustomer(a.c))!.name, 'Secret customer'))
  })
})
