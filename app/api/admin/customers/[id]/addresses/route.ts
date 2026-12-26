import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { companyCountry, deleteAddress, readAddress, saveAddress } from '@/lib/customers'

type Params = { params: Promise<{ id: string }> }
// Adds an address, or changes the one named by `id`.
export const POST = route(async (req, { params }: Params) => {
  const actor = await requirePermission('customers.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>, { customer, address } = await saveAddress(id, String(body.id ?? ''), readAddress(body, await companyCountry()))
  await audit(actor.id, 'customer.address_saved', 'Customer', id, { name: customer, city: address.city })
  return reply({ id: address.id })
})
export const DELETE = route(async (req, { params }: Params) => {
  const actor = await requirePermission('customers.manage')
  const { id } = await params, { customer, address } = await deleteAddress(id, String((await req.json()).id ?? ''))
  await audit(actor.id, 'customer.address_deleted', 'Customer', id, { name: customer, line: address.line1, city: address.city })
  return reply({ ok: true })
})
