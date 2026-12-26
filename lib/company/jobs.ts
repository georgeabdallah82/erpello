import { activeCompanies, type Company } from '@/lib/control/companies'
import { runAsCompany } from '@/lib/company/current'

export type JobResult = { company: string; ok: boolean; error?: string }
// Runs a scheduled job for each company, a few at a time. Each run can only reach its own company's data, and one
// company's failure never stops the others.
export async function forEachCompany(job: (company: Company) => Promise<unknown>, options: { atOnce?: number; companies?: Company[] } = {}): Promise<JobResult[]> {
  const queue = [...(options.companies ?? await activeCompanies())]
  const results: JobResult[] = []
  const worker = async () => {
    for (let company = queue.shift(); company; company = queue.shift()) {
      const now = company
      try { await runAsCompany(now, () => job(now)); results.push({ company: now.id, ok: true }) }
      catch (error) { console.error('[job] failed for company', now.id, error); results.push({ company: now.id, ok: false, error: error instanceof Error ? error.name : 'Error' }) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.atOnce ?? 3, queue.length) }, worker))
  return results
}
