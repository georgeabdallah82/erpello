import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getCompanyProfile } from '@/lib/company/profile'
import { pictureType, removeFile, writeFile } from '@/lib/files'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

const MAX = 1024 * 1024

export const POST = route(async req => {
  const actor = await requirePermission('settings.manage')
  if (Number(req.headers.get('content-length') || 0) > MAX) throw userError('company.logo.size', 413)
  const data = await req.arrayBuffer()
  if (data.byteLength > MAX) throw userError('company.logo.size', 413)
  const picture = pictureType(data)
  if (!picture) throw userError('company.logo.type')
  const path = `branding/logo-${crypto.randomUUID()}.${picture.extension}`
  if (!await writeFile(path, data, picture.type)) throw userError('company.logo.storage', 503)
  const old = (await getCompanyProfile()).logoFile
  await db.companyProfile.update({ where: { id: 1 }, data: { logoFile: path } })
  if (old) await removeFile(old)
  await audit(actor.id, 'company.logo_updated', 'CompanyProfile', '1')
  return reply({ ok: true })
})

export const DELETE = route(async () => {
  const actor = await requirePermission('settings.manage')
  const old = (await getCompanyProfile()).logoFile
  await db.companyProfile.update({ where: { id: 1 }, data: { logoFile: null } })
  if (old) { await removeFile(old); await audit(actor.id, 'company.logo_removed', 'CompanyProfile', '1') }
  return reply({ ok: true })
})
