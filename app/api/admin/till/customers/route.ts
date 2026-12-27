import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { pointsOf } from '@/lib/points-server'
import { findCustomers, owedBy } from '@/lib/receivables-server'

// Customers by name, code or phone; or what ?id owes, or has paid ahead.
export const GET = route(async req => {
  await requirePermission('pos.sell')
  const query = new URL(req.url).searchParams, id = query.get('id')
  return reply(id ? { ...await owedBy(db, id), points: await pointsOf(db, id) } : { customers: await findCustomers(query.get('q')) })
})
