import { readDay } from '@/lib/batches'

// The days a report is about, from its address: this month so far, unless both days make sense.
export function rangeOf(query: { from?: string; to?: string }, today: string) {
  const good = (raw: unknown) => { try { return typeof raw === 'string' && readDay(raw) ? raw : '' } catch { return '' } }, from = good(query.from) || `${today.slice(0, 7)}-01`, to = good(query.to) || today
  return from <= to ? { from, to } : { from: to, to: from }
}

const DAY = 86_400_000, at = (day: string) => Date.parse(`${day}T00:00:00Z`), iso = (n: number) => new Date(n).toISOString().slice(0, 10)
// The same day so many months away, or that month's last day.
function monthsFrom(day: string, months: number) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return iso(Date.UTC(y, m - 1 + months, Math.min(d, last)))
}
const endOfMonth = (day: string) => { const [y, m] = day.split('-').map(Number); return iso(Date.UTC(y, m, 0)) }
export type Range = { from: string; to: string }
export const daysIn = ({ from, to }: Range) => Math.round((at(to) - at(from)) / DAY) + 1
export const shiftDays = (day: string, n: number) => iso(at(day) + n * DAY)
// What a period is compared with. From the first of a month: the same days of as many months before, a whole month with a whole month.
// Any other days: as many just before.
export function rangeBefore(range: Range, how: 'before' | 'year'): Range {
  const { from, to } = range, whole = to === endOfMonth(to), back = (n: number) => { const end = monthsFrom(to, -n); return { from: monthsFrom(from, -n), to: whole ? endOfMonth(end) : end } }
  if (how === 'year') return back(12)
  if (!from.endsWith('-01')) return { from: shiftDays(from, -daysIn(range)), to: shiftDays(from, -1) }
  const [y, m] = from.split('-').map(Number), [y2, m2] = to.split('-').map(Number)
  return back((y2 - y) * 12 + m2 - m + 1)
}
// The periods a report offers at a press.
export const PERIODS = ['today', 'week', 'month', 'last', 'year', 'lastYear'] as const
export function periodOf(p: typeof PERIODS[number], today: string): Range {
  const first = `${today.slice(0, 7)}-01`, year = today.slice(0, 4), before = monthsFrom(first, -1)
  return p === 'today' ? { from: today, to: today } : p === 'week' ? { from: shiftDays(today, -6), to: today } : p === 'month' ? { from: first, to: today }
    : p === 'last' ? { from: before, to: endOfMonth(before) } : p === 'year' ? { from: `${year}-01-01`, to: today } : { from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31` }
}
export { endOfMonth }
