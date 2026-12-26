import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requireOwnAccount } from '@/lib/auth'
import { replaceBackupCodes } from '@/lib/control/people'
import { hashBackupCode, newBackupCodes } from '@/lib/two-step'

export const POST = route(async () => {
  const user = await requireOwnAccount()
  await assertRecentSignIn(user)
  const backupCodes = newBackupCodes()
  await replaceBackupCodes(user.access.identity.id, await Promise.all(backupCodes.map(hashBackupCode)))
  await audit(user.id, 'user.backup_codes_new', 'User', user.id)
  return reply({ backupCodes })
})
