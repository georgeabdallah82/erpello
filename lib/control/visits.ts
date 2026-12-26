import { runAsCompany } from '@/lib/company/current'
import { COMPANY_COLUMNS, companyFromRow } from '@/lib/control/companies'
import { control } from '@/lib/control/db'
import type { Access, Identity } from '@/lib/control/people'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

// Whoever runs Erpello, working inside a client's company (docs/decisions/009-super-admin.md). Also in one that is turned
// off: that closes it for the client, not for the super admin. The caller has checked that this is an operator.
export async function operatorAccess(operator: Identity, companyId: string): Promise<Access | null> {
  const [row] = await control(`SELECT ${COMPANY_COLUMNS} FROM company c WHERE c.id = $1`, [companyId])
  return row ? { company: await companyFromRow(row), identity: operator, userId: operator.id, operator: true } : null
}
// Their row in the client's database, so that everything they do there is written under a name. The email is one nobody
// can have, so it never collides with a person of the client, and never tells the client the operator's own.
export async function openAsOperator(operator: Identity, companyId: string) {
  const access = await operatorAccess(operator, companyId)
  if (!access) throw userError('operator.err.gone', 404)
  await runAsCompany(access.company, async () => {
    const row = { name: 'Erpello', role: 'OPERATOR' as const, isActive: true, staffRoleId: null }
    await db.user.upsert({ where: { id: operator.id }, create: { id: operator.id, email: `${operator.id}@erpello.invalid`, ...row }, update: row })
    await db.auditLog.create({ data: { actorId: operator.id, action: 'operator.opened', entity: 'CompanyProfile', entityId: '1' } })
  })
  return access.company
}
