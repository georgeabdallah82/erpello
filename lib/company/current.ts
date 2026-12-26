import { AsyncLocalStorage } from 'node:async_hooks'
import type { Company } from '@/lib/control/companies'
import { onWorkers } from '@/lib/request-context'

// Which company the running code works for. This is the ONLY place that decides it, and everything that touches a
// company's data asks here: the database (lib/prisma.ts), files (lib/files.ts), caches and jobs.
//
//   1. runAsCompany(company, work): jobs, and the sign-in steps before a session exists.
//   2. The signed-in session, checked against the control database on every request (lib/session.ts).
//   3. bindProcessToCompany(company): scripts and tests only. Refused on Workers and in production.
//
// Nothing the browser sends is read, and there is no default: without a company the work is refused.
export class NoCompanyError extends Error {
  constructor() { super('UNAUTHORIZED'); this.name = 'NoCompanyError' }
}

// On globalThis because Next bundles routes separately and every bundle must see the same scope.
const g = globalThis as any
const scope: AsyncLocalStorage<Company> = (g[Symbol.for('erpello.companyScope')] ??= new AsyncLocalStorage<Company>())
let processCompany: Company | null = null

export const scopedCompany = (): Company | null => scope.getStore() ?? null
export function runAsCompany<T>(company: Company, work: () => T | Promise<T>): Promise<T> {
  // Awaited inside, so a query that is only prepared by `work` still runs for this company.
  return scope.run(company, async () => await work())
}
export function bindProcessToCompany(company: Company | null) {
  if (onWorkers || process.env.NODE_ENV === 'production') throw new Error('A process can only be bound to a company in scripts and tests')
  processCompany = company
}

export async function currentCompany(captured: Company | null = scopedCompany()): Promise<Company> {
  if (captured) return captured
  if (processCompany) return processCompany
  const { sessionAccess } = await import('@/lib/session')
  const access = await sessionAccess()
  if (!access) throw new NoCompanyError()
  return access.company
}
