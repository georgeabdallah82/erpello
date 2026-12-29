import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { deleteOptionList, saveOptionList } from '@/lib/option-lists-server'

// The company's own lists of sizes and colours.
export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  const { id, ...list } = await saveOptionList('', await req.json())
  await audit(actor.id, 'optionList.created', 'OptionList', id, list)
  return reply({ id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('products.manage')
  const body = await req.json() as Record<string, unknown>, { id, ...list } = await saveOptionList(String(body.id || '-'), body)
  await audit(actor.id, 'optionList.updated', 'OptionList', id, list)
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('products.manage')
  const id = String((await req.json()).id ?? '')
  await audit(actor.id, 'optionList.deleted', 'OptionList', id, await deleteOptionList(id))
  return reply({ ok: true })
})
