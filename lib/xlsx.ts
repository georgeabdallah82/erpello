import { userError } from '@/lib/user-error'

// Excel files (.xlsx), written and read with no extra package. An .xlsx file is a zip of XML parts. The writer comes
// from the source; the reader is new, because a CSV opened in Excel loses the zeros in front of a barcode and turns a
// long one into 5.28E+12, while an .xlsx keeps them.
export type Cell = string | number | null | undefined
export type Sheet = { name: string; rows: Cell[][]; widths?: number[]; textColumns?: number[] }

const enc = new TextEncoder()
const xml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')

// A1-style column letters: 0 -> A, 25 -> Z, 26 -> AA.
export function columnName(i: number): string {
  let n = i + 1, out = ''
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26) }
  return out
}
// Excel sheet names: at most 31 characters, none of : \ / ? * [ ], and different from each other.
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((raw, i) => {
    let name = raw.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${name.slice(0, 28)} ${k}`
    used.add(name.toLowerCase())
    return name
  })
}
// Text is written as text, so Excel never runs a cell that starts with = as a formula. `textColumns` keep what is
// typed there later as text too: codes.
function sheetXml({ rows, widths = [], textColumns = [] }: Sheet): string {
  const columns = Math.max(widths.length, ...textColumns.map(c => c + 1))
  const cols = columns > 0 ? `<cols>${Array.from({ length: columns }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${widths[i] ?? 12}" customWidth="1"${textColumns.includes(i) ? ' style="1"' : ''}/>`).join('')}</cols>` : ''
  const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
    const ref = `${columnName(c)}${r + 1}`, style = textColumns.includes(c) ? ' s="1"' : ''
    if (v === null || v === undefined || v === '') return ''
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`
    return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`
  }).join('')}</row>`).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`
}

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const squeeze = async (data: Uint8Array) => new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())

async function zip(files: { name: string; data: Uint8Array }[]): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [], central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), packed = await squeeze(f.data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 8, true)
    local.setUint16(12, 0x21, true); local.setUint32(14, crc, true); local.setUint32(18, packed.length, true); local.setUint32(22, f.data.length, true); local.setUint16(26, name.length, true)
    chunks.push(new Uint8Array(local.buffer), name, packed)
    const cd = new DataView(new ArrayBuffer(46))
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 8, true)
    cd.setUint16(14, 0x21, true); cd.setUint32(16, crc, true); cd.setUint32(20, packed.length, true); cd.setUint32(24, f.data.length, true); cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true)
    central.push(new Uint8Array(cd.buffer), name)
    offset += 30 + name.length + packed.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, central.reduce((n, c) => n + c.length, 0), true); end.setUint32(16, offset, true)
  const all = [...chunks, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of all) { out.set(c, at); at += c.length }
  return out
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', TYPES = 'application/vnd.openxmlformats-officedocument.spreadsheetml', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACKAGE = 'http://schemas.openxmlformats.org/package/2006', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
export function buildXlsx(sheets: Sheet[]) {
  const names = sheetNames(sheets.map(s => s.name)), each = (work: (n: string, i: number) => string) => names.map(work).join('')
  const xf = (format: number) => `<xf numFmtId="${format}" fontId="0" fillId="0" borderId="0" xfId="0"${format ? ' applyNumberFormat="1"' : ''}/>`
  return zip([
    ['[Content_Types].xml', `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPES}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPES}.styles+xml"/>${each((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPES}.worksheet+xml"/>`)}</Types>`],
    ['_rels/.rels', `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${each((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACKAGE}/relationships">${each((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)}<Relationship Id="rId${names.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2">${xf(0)}${xf(49)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s).slice(HEAD.length)]),
  ].map(([name, text]) => ({ name, data: enc.encode(HEAD + text) })))
}

// ---- Reading ----
// A small file can unpack into gigabytes, so unpacking stops at this size.
const MAX_UNPACKED = 24 * 1024 * 1024
async function unzip(data: Uint8Array<ArrayBuffer>) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), entries = new Map<string, { method: number; size: number; at: number }>()
  let end = data.length - 22
  while (end >= 0 && end > data.length - 66_000 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('no zip directory')
  let at = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad zip directory')
    const nameLength = view.getUint16(at + 28, true)
    entries.set(new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength)), { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true) })
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  let left = MAX_UNPACKED
  return async (name: string): Promise<string | null> => {
    const entry = entries.get(name)
    if (!entry) return null
    const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true), packed = data.subarray(start, start + entry.size)
    if (entry.method !== 0 && entry.method !== 8) throw new Error('unknown zip method')
    const stream = new Blob([packed]).stream(), reader = (entry.method ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream).getReader(), decoder = new TextDecoder()
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return (text + decoder.decode()).replace(/<(\/?)[A-Za-z][\w.-]*:/g, '<$1') // some programs write <x:row>
      left -= value.length
      if (left < 0) { await reader.cancel(); throw userError('import.err.size', 413) }
      text += decoder.decode(value, { stream: true })
    }
  }
}
const attribute = (attributes: string, name: string) => new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(attributes)?.[1]
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) => {
  const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0
  return name ? ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[name] ?? whole : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
}).replace(/_x000D_/g, '')
// The text of a cell, without the reading aids (<rPh>) some languages add.
const textIn = (part: string) => [...part.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => plain(m[1])).join('')
const columnIndex = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
// 19.990000000000002 is how Excel stores 19.99.
const numberText = (raw: string) => { const n = Number(raw); return Number.isFinite(n) ? Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(15))) : raw }

// The first sheet, as text cells, with the row numbers Excel shows.
export async function readXlsx(data: Uint8Array<ArrayBuffer>): Promise<{ line: number; cells: string[] }[]> {
  const part = await unzip(data)
  const workbook = await part('xl/workbook.xml'), links = await part('xl/_rels/workbook.xml.rels')
  const id = attribute(/<sheet\s([^>]*)>/.exec(workbook ?? '')?.[1] ?? '', 'id')
  const target = [...(links ?? '').matchAll(/<Relationship\s([^>]*)>/g)].map(m => m[1]).find(a => attribute(a, 'Id') === id)
  const path = target && attribute(target, 'Target'), sheet = path && await part(path.startsWith('/') ? path.slice(1) : `xl/${path}`)
  if (!sheet) throw new Error('no sheet')
  const shared = [...(await part('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map(m => textIn(m[1] ?? ''))
  let line = 0
  return [...sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, attributes, body]) => {
    line = Number(attribute(attributes, 'r')) || line + 1
    const cells: string[] = []
    let next = 0
    for (const [, a, inside = ''] of (body ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attribute(a, 'r'), at = ref ? columnIndex(ref) : next, type = attribute(a, 't'), value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inside)?.[1] ?? ''
      next = at + 1
      if (at < 0 || at > 300) continue
      cells[at] = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? textIn(inside) : type === 'b' ? (value === '1' ? 'true' : 'false') : type ? plain(value) : value ? numberText(value) : ''
    }
    return { line, cells: Array.from(cells, c => c ?? '') }
  })
}
