import { syncBooks } from '@/lib/accounting-sync'
import { reply, route } from '@/lib/api'
import { forEachCompany } from '@/lib/company/jobs'
import { requireJob } from '@/lib/job-pass'
import { settleWaiting } from '@/lib/online-payments'

// The night's work, for every company. One company's failure is logged and never stops the others.
export const POST = route(async req => {
  await requireJob(req, 'daily')
  const results = await forEachCompany(async () => { await settleWaiting(); await syncBooks() }), failed = results.filter(r => !r.ok).length
  return reply({ companies: results.length, failed }, failed ? 500 : 200)
})
