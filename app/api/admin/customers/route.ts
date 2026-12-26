import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { companyCountry, createCustomer, deleteCustomer, readCustomer, updateCustomer } from '@/lib/customers'
import { hasPermission } from '@/lib/permissions'

const may = (user: Parameters<typeof hasPermission>[0]) => ({ groups: hasPermission(user, 'customerTags.manage'), lists: hasPermission(user, 'priceLists.manage') })
// `anyway`: save although someone else has the same phone or email.
export const POST = route(async req => {
  const actor = await requirePermission('customers.manage')
  const body = await req.json() as Record<string, unknown>, customer = await createCustomer(readCustomer(body, await companyCountry()), may(actor), body.anyway === true)
  await audit(actor.id, 'customer.created', 'Customer', customer.id, { name: customer.name, code: customer.code })
  return reply({ id: customer.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('customers.manage')
  const body = await req.json() as Record<string, unknown>, { customer, changed } = await updateCustomer(String(body.id ?? ''), readCustomer(body, await companyCountry()), may(actor), body.anyway === true)
  if (changed.length) await audit(actor.id, 'customer.updated', 'Customer', customer.id, { name: customer.name, changed, active: customer.active })
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('customers.manage')
  const id = String((await req.json()).id ?? ''), gone = await deleteCustomer(id)
  await audit(actor.id, 'customer.deleted', 'Customer', id, gone)
  return reply({ ok: true })
})
