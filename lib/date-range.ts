import { readDay } from '@/lib/batches'

// The days a report is about, from its address: this month so far, unless both days make sense.
export function rangeOf(query: { from?: string; to?: string }, today: string) {
  const good = (raw: unknown) => { try { return typeof raw === 'string' && readDay(raw) ? raw : '' } catch { return '' } }, from = good(query.from) || `${today.slice(0, 7)}-01`, to = good(query.to) || today
  return from <= to ? { from, to } : { from: to, to: from }
}
