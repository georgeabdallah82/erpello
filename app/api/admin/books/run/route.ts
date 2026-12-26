import { syncBooks } from '@/lib/accounting-sync'
import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'

export const POST = route(async () => {
  const actor = await requirePermission('accounting.manage'), run = await syncBooks(actor.id)
  await audit(actor.id, 'books.updated', 'JournalEntry', undefined, { entries: run.entries })
  return reply(run)
})
