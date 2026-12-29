import { userError } from '@/lib/user-error'

// The company's own lists of sizes and colours. On a product a list is picked instead of typed, and the code of each choice becomes
// part of the item's SKU: 100001, Burgundy (60) and size 50 give 100001-60-50.
export type OptionValue = { name: string; code: string | null }
export type OptionList = { id: string; name: string; option: string; values: OptionValue[] }
export const MAX_LISTS = 200, MAX_VALUES = 100
const text = (value: unknown, max: number) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max)

export function readOptionList(raw: Record<string, unknown>): Omit<OptionList, 'id'> {
  const name = text(raw.name, 80), option = text(raw.option, 60)
  if (!name || !option) throw userError('optionLists.err.name')
  const values = (Array.isArray(raw.values) ? raw.values as Record<string, unknown>[] : []).map(v => ({ name: text(v?.name, 80), code: text(v?.code, 12).toUpperCase() || null })).filter(v => v.name || v.code)
  if (!values.length || values.some(v => !v.name)) throw userError('optionLists.err.values')
  if (values.length > MAX_VALUES) throw userError('optionLists.err.many', 400, undefined, { max: MAX_VALUES })
  // A comma would split it in two on the product.
  const comma = new RegExp('[,\\u060c]'), split = values.find(v => comma.test(v.name)); if (split) throw userError('optionLists.err.comma', 400, undefined, { name: split.name })
  const bad = values.find(v => v.code && !/^[A-Z0-9]+$/.test(v.code)); if (bad) throw userError('optionLists.err.code', 400, undefined, { name: bad.name })
  for (const seen of [values.map(v => v.name.toLowerCase()), values.flatMap(v => v.code ?? [])]) { const twice = seen.find((x, i) => seen.indexOf(x) < i); if (twice) throw userError('optionLists.err.twice', 400, undefined, { name: twice }) }
  return { name, option, values }
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
// The list an option on a product came from: the one picked ('typed': none), or the one that has all its choices.
export const listOf = (lists: OptionList[], option: string, values: string[], picked?: string) => lists.find(l => l.id === picked) ?? (picked !== 'typed' && values.length ? lists.find(l => same(l.option, option) && values.every(v => l.values.some(x => same(x.name, v)))) : undefined)
// A choice's part of the SKU. Empty when nothing can be made of it, as from Arabic letters without a code.
export const codeIn = (list: OptionList, value: string) => { const v = list.values.find(x => same(x.name, value)); return v?.code || value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) }
