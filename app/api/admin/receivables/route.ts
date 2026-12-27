import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { findCustomers } from '@/lib/receivables-server'

// Customers by name, code or phone, to choose one for an invoice.
export const GET = route(async req => {
  await requirePermission('receivables.manage')
  return reply({ customers: await findCustomers(new URL(req.url).searchParams.get('q')) })
})
