import { db } from '@/lib/prisma'
import { runInBackground } from '@/lib/background'

// Writes the company's activity log after the response has gone out, so a save doesn't wait for it. A failed log write
// never fails the save; it is reported in the server log.
export async function audit(actorId: string | null | undefined, action: string, entity: string, entityId?: string, metadata?: unknown) {
  runInBackground(
    db.auditLog.create({ data: { actorId: actorId || null, action, entity, entityId: entityId || null, metadataJson: metadata === undefined ? null : JSON.stringify(metadata) } })
      .catch(error => console.error('[audit] could not record', action, error)),
  )
}
