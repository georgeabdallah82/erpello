import { userError } from '@/lib/user-error'
import { readXlsx } from '@/lib/xlsx'

// Any spreadsheet someone uploads, as column names and rows of text: Excel (.xlsx) or CSV.
export type Table = { headers: string[]; rows: { line: number; cells: string[] }[] }
export const MAX_FILE_BYTES = 3 * 1024 * 1024

export function parseCsv(source: string): { line: number; cells: string[] }[] {
  // Excel writes ; between cells in some countries, and a tab when a sheet is copied.
  const first = source.slice(0, source.search(/[\r\n]|$/)).replace(/"[^"]*"/g, ''), comma = [',', ';', '\t'].map(c => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  const endRow = () => { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = '' }
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted) { if (ch !== '"') cell += ch; else if (source[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (ch === '"' && cell === '') quoted = true
    else if (ch === comma) { row.push(cell); cell = '' }
    else if (ch === '\n') endRow()
    else cell += ch
  }
  if (quoted) throw userError('import.err.quote')
  if (cell !== '' || row.length) endRow()
  return rows.map((cells, i) => ({ line: i + 1, cells }))
}

export async function readTable(data: Uint8Array<ArrayBuffer>): Promise<Table> {
  if (data.byteLength > MAX_FILE_BYTES) throw userError('import.err.size', 413)
  let rows: { line: number; cells: string[] }[]
  if (data[0] === 0x50 && data[1] === 0x4b) {
    try { rows = await readXlsx(data) } catch (e) { if (e instanceof Error && e.name === 'UserError') throw e; throw userError('import.err.unreadable') }
  } else {
    let text: string
    // Not UTF-8, or not text: an old Excel file, or a CSV that would turn Arabic into question marks.
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { throw userError('import.err.unreadable') }
    if (text.includes('\0')) throw userError('import.err.unreadable')
    rows = parseCsv(text)
  }
  const filled = rows.map(r => ({ line: r.line, cells: r.cells.map(c => c.replace(/\u00a0/g, ' ').trim()) })).filter(r => r.cells.some(Boolean)), head = filled.shift()
  if (!head || !filled.length) throw userError('import.err.empty')
  const seen = new Set<string>()
  for (const h of head.cells) { if (h && seen.has(h.toLowerCase())) throw userError('import.err.columnTwice', 400, undefined, { name: h }); seen.add(h.toLowerCase()) }
  return { headers: head.cells, rows: filled }
}
