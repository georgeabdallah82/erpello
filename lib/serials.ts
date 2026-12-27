import { userError } from '@/lib/user-error'

// Serial numbers as people type or scan them. No database here.
export const MOST_SERIALS = 1000, SERIAL_LENGTH = 60
export const cleanSerial = (raw: unknown) => String(raw ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
// A scanner ends each with Enter; a list is pasted with one on each line.
export const splitSerials = (raw: string) => [...new Set(raw.split(/[\n\r\t,;]+/).map(cleanSerial).filter(Boolean))]
export function readSerials(raw: unknown): string[] {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > MOST_SERIALS) throw userError('error.invalid')
  const codes = raw.map(cleanSerial).filter(Boolean), twice = codes.find((c, i) => codes.indexOf(c) !== i), long = codes.find(c => c.length > SERIAL_LENGTH)
  if (long) throw userError('serials.err.long', 400, undefined, { code: long.slice(0, 20), max: SERIAL_LENGTH })
  if (twice) throw userError('serials.err.twice', 400, undefined, { code: twice })
  return codes
}
export const SERIAL_STATES = ['ON_SHELF', 'SOLD', 'AWAY', 'OFF'] as const
export type SerialState = typeof SERIAL_STATES[number]
export const SERIAL_PILL: Record<SerialState, string> = { ON_SHELF: 'pill pill-ok', SOLD: 'pill', AWAY: 'pill pill-wait', OFF: 'pill pill-bad' }
export type SerialKind = 'ADDED' | 'RECEIVED' | 'SOLD' | 'BACK' | 'SENT' | 'ARRIVED' | 'SUPPLIER' | 'OFF'
