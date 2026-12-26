import { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'

// The activity log, read. It opens on what the company's own people did. What whoever runs Erpello did in there is the
// same log, listed by itself: chosen as "Erpello", and never hidden (docs/decisions/009-super-admin.md).
export const ERPELLO = 'erpello'
const OPERATORS: Prisma.AuditLogWhereInput = { actor: { is: { role: 'OPERATOR' } } }
export async function activity(input: { who?: string; page: number; size: number }) {
  const people = await db.user.findMany({ where: { role: { not: 'CUSTOMER' } }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } }), own = people.filter(p => p.role !== 'OPERATOR')
  const who = input.who === ERPELLO || own.some(p => p.id === input.who) ? input.who! : ''
  // An entry without a person is Erpello's own work at night: it belongs with the company's.
  const where: Prisma.AuditLogWhereInput = who === ERPELLO ? OPERATORS : who ? { actorId: who } : { OR: [{ actorId: null }, { actor: { is: { role: { not: 'OPERATOR' } } } }] }
  const [total, byErpello] = await Promise.all([db.auditLog.count({ where }), db.auditLog.count({ where: OPERATORS })])
  const pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.auditLog.findMany({ where, include: { actor: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * input.size, take: input.size })
  return { rows, who, page, pages, byErpello, people: own, names: new Map(people.map(p => [p.id, p.name])) }
}
