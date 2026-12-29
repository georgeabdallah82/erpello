import { inUnits, scaleOf, sumText, type Sums } from '@/lib/measures'
import type { MessageKey, Vars } from '@/lib/i18n'
import type { Cell as SheetCell } from '@/lib/xlsx'

// A report: its columns and rows, made once and shown both on the page and in the Excel file, so the two always agree.
// No database here. See docs/decisions/029-reports.md.
export type Say = (key: MessageKey, vars?: Vars) => string
export type Kind = 'text' | 'code' | 'money' | 'count' | 'qty' | 'percent' | 'day'
// `v`: whole cents, a count, a percentage or a day (2026-12-31), by the column's kind. `href`: where a press leads. `sub`: under it, on the page only.
export type Cell = { v?: string | number | null; sums?: Sums; measure?: string; href?: string; sub?: string; bad?: boolean; bar?: number; pill?: 'ok' | 'wait' | 'bad' }
export type Column = { label: string; kind: Kind; wide?: number; sub?: string }
export type Report = { columns: Column[]; rows: Cell[][]; total: Cell[] | null; count: number; page: number; pages: number; notes: string[]; warn?: string }
// `warn`: what makes the figures wrong, said above them.
export const MAX_ROWS = 20_000
export type Part = { page: number; size: number }
export const pageOf = (count: number, { page, size }: Part) => { const pages = Math.max(1, Math.ceil(count / size)); return { pages, page: Math.min(pages, Math.max(1, page)) } }

// How much of the sale is profit, in percent with one decimal. Null when nothing was sold.
export const marginOf = (net: number, cost: number) => (net > 0 ? Math.round((net - cost) / net * 1000) / 10 : null)
// How much more, or less, than before. Null when there is nothing to compare with.
export const changeOf = (now: number, before: number) => (before > 0 ? Math.round((now - before) / before * 1000) / 10 : null)
// How many days the stock lasts at the pace of these days. Null when none was sold.
export const daysLeft = (stock: number, sold: number, days: number) => (sold > 0 ? Math.max(0, Math.round(stock * days / sold)) : null)

export function sheetCell(c: Cell, kind: Kind, t: Say): SheetCell {
  if (c.sums) return c.sums.KG || c.sums.L || c.sums.M ? sumText(t, c.sums).replace(/\u00a0/g, ' ') : c.sums.pieces
  if (c.v === null || c.v === undefined) return null
  if (kind === 'money') return Number(c.v) / 100
  return kind === 'qty' ? inUnits(Number(c.v), c.measure) : c.v
}
export function reportSheet(name: string, r: Report, t: Say) {
  // Kilos, litres and metres are numbers in the file, so what they are is said beside them.
  const at = r.columns.findIndex(c => c.kind === 'qty'), measured = at >= 0 && r.rows.some(row => scaleOf(row[at]?.measure) !== 1)
  const line = (cells: Cell[]) => [...r.columns.map((c, i) => sheetCell(cells[i] ?? {}, c.kind, t)), ...(measured ? [scaleOf(cells[at]?.measure) === 1 ? null : t(`measure.${cells[at].measure as 'KG'}`)] : [])]
  return { name, rows: [[...r.columns.map(c => c.label), ...(measured ? [t('measure.by')] : [])], ...r.rows.map(line), ...(r.total ? [line(r.total)] : [])], widths: r.columns.map(c => c.wide ?? (c.kind === 'text' ? 30 : 14)), textColumns: r.columns.flatMap((c, i) => (c.kind === 'code' ? [i] : [])) }
}
