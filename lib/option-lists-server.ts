import { MAX_LISTS, readOptionList, type OptionList } from '@/lib/option-lists'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

export const optionLists = (): Promise<OptionList[]> => db.optionList.findMany({ orderBy: [{ option: 'asc' }, { name: 'asc' }], select: { id: true, name: true, option: true, values: { orderBy: { position: 'asc' }, select: { name: true, code: true } } } })
// Products keep the sizes they have: a list only helps to choose them.
export async function saveOptionList(id: string, raw: Record<string, unknown>) {
  const { name, option, values } = readOptionList(raw)
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('option-lists'))`
    if (await tx.optionList.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, NOT: { id } }, select: { id: true } })) throw userError('optionLists.err.taken', 409, undefined, { name })
    if (id) { if (!(await tx.optionList.updateMany({ where: { id }, data: { name, option } })).count) throw userError('optionLists.err.gone', 404); await tx.optionListValue.deleteMany({ where: { listId: id } }) }
    else if (await tx.optionList.count() >= MAX_LISTS) throw userError('optionLists.err.lists', 400, undefined, { max: MAX_LISTS })
    const listId = id || (await tx.optionList.create({ data: { name, option } })).id
    await tx.optionListValue.createMany({ data: values.map((v, position) => ({ ...v, listId, position })) })
    return { id: listId, name, option, count: values.length }
  })
}
export async function deleteOptionList(id: string) {
  const list = await db.optionList.findUnique({ where: { id }, select: { name: true } })
  if (!list || !(await db.optionList.deleteMany({ where: { id } })).count) throw userError('optionLists.err.gone', 404)
  return list
}
