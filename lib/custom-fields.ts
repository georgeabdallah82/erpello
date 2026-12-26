import { userError } from '@/lib/user-error'

// Custom fields on products. The names on the left are the ones the database has always used.
export const FIELD_TYPES = ['single_line_text_field', 'number_decimal', 'date', 'boolean'] as const
export type FieldType = typeof FIELD_TYPES[number]
export function cleanFieldValue(type: string, name: string, value: string): string {
  const bad = () => userError('fields.err.value', 400, undefined, { name })
  if (type === 'number_decimal') { if (!/^-?\d{1,15}(\.\d{1,6})?$/.test(value)) throw bad() }
  else if (type === 'date') { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw bad() }
  else if (type === 'boolean') { if (value !== 'true' && value !== 'false') throw bad() }
  return value
}
