import { CATEGORY_DEPTH, INSIDE, categoryTree, deepest, withAbove, type CategoryRow } from '@/lib/category-tree'
import { cleanFieldValue } from '@/lib/custom-fields'
import { LOCALES, messagesFor, translator, type MessageKey, type Vars } from '@/lib/i18n'
import { codesFor, codesText, parseCodes, type ItemCode, type StoredCode } from '@/lib/item-codes'
import { EXEMPT, VAT } from '@/lib/lists'
import { MEASURES } from '@/lib/measures'
import { PRODUCT_STATUSES, WEIGHT_UNITS, readProduct, type ProductInput } from '@/lib/product-input'
import type { Table } from '@/lib/table-file'
import { UserError } from '@/lib/user-error'
import { optionKey, parseOptionJson, type Option } from '@/lib/variant-plan'

// Products > Import and export: what a spreadsheet's columns mean, and what importing it would do. No database here.
// - Nothing is saved before the person has seen, row by row, what it adds and changes. One problem stops the whole file.
// - Only filled-in cells count: a file with SKU and Price changes prices and nothing else; an empty cell keeps what is there.
// - Each product ends up as the same whole product its page would send, checked by the same rules (readProduct).

type Kind = 'code' | 'text' | 'money' | 'number' | 'bool' | 'status' | 'list' | 'options' | 'measure' | 'codes' | 'tax'
const column = <K extends string>(key: K, label: MessageKey, kind: Kind, width = 14, aliases: string[] = []) => ({ key, label, kind, width, aliases })
export const COLUMNS = [
  column('sku', 'products.sku', 'code', 16),
  column('variantOf', 'import.col.variantOf', 'code', 18),
  column('name', 'common.name', 'text', 30, ['title', 'product name']),
  column('options', 'import.col.options', 'options', 24),
  column('basePrice', 'products.price', 'money', 10),
  column('compareAtPrice', 'products.compareAt', 'money', 14, ['compare-at price', 'compare at price', 'old price']),
  column('costPrice', 'products.cost', 'money', 10, ['cost price', 'cost per item']),
  column('barcode', 'products.barcode', 'code', 18),
  column('codes', 'codes.title', 'codes', 30, ['other barcodes', 'alternative barcodes', 'extra barcodes']),
  column('status', 'common.status', 'status', 12),
  column('categories', 'products.categories', 'list', 24, ['category', 'collections']),
  column('tags', 'products.tags', 'list', 18),
  column('brand', 'products.brand', 'text'),
  column('vendor', 'products.vendor', 'text', 14, ['vendor']),
  column('productType', 'products.type', 'text', 14, ['product type']),
  column('description', 'products.description', 'text', 40),
  column('taxId', 'import.col.tax', 'tax', 16, ['taxable', 'vat applies', 'vat', 'تخضع للضريبة']),
  column('trackInventory', 'import.col.track', 'bool', 12, ['track stock']),
  column('measure', 'measure.by', 'measure', 12, ['unit', 'uom', 'unit of measure']),
  column('continueSellingWhenOutOfStock', 'import.col.oversell', 'bool', 18, ['sell when out of stock']),
  column('requiresShipping', 'import.col.ships', 'bool', 18, ['requires shipping']),
  column('weight', 'products.weight', 'number', 10),
  column('weightUnit', 'products.weight.unit', 'text', 10),
]
export type ColumnKey = typeof COLUMNS[number]['key']
// What a row for a size or colour can hold; its other cells belong to the product.
const VARIANT_KEYS: ColumnKey[] = ['basePrice', 'compareAtPrice', 'costPrice', 'barcode', 'codes', 'options']
const STOCK_WORDS = ['stock', 'quantity', 'inventory', 'المخزون', 'الكمية']

type Value = string | number | boolean | string[] | Option | ItemCode[]
type Values = Partial<Record<ColumnKey, Value>>
export type Field = { id: string; name: string; type: string }
export type Problem = { key: MessageKey; vars?: Vars }
// How a value reads on the page: text, an amount of money, a word from the language file, or nothing.
export type Shown = null | string | { cents: number } | { key: MessageKey }
export type Change = { label: MessageKey; vars?: Vars; from: Shown; to: Shown }
export type Action = 'create' | 'update' | 'same' | 'skip' | 'problem'
export type Entry = { line: number; sku: string; name: string; variant: string | null; action: Action; changes: Change[]; notes: Problem[]; problems: Problem[] }

const words = (key: MessageKey) => LOCALES.map(l => messagesFor(l)[key].toLowerCase())
export const fold = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
// Arabic digits, decimal point and thousands mark read as 0 to 9, a point and a comma.
const latin = (s: string) => [...s].map(c => { const n = c.charCodeAt(0); return n >= 0x660 && n <= 0x669 ? String(n - 0x660) : n >= 0x6f0 && n <= 0x6f9 ? String(n - 0x6f0) : n === 0x66b ? '.' : n === 0x66c ? ',' : c }).join('')
function decimal(raw: string): number | null {
  let s = latin(raw).replace(/\s/g, '')
  s = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.')
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null
}
// Dollars only: an amount in pounds is refused, never read as dollars.
export function parseMoney(raw: string): number | null { const n = decimal(raw.replace(/^\s*(US)?\$|\$\s*$|\bUSD\b/gi, '')); return n === null ? null : Math.round(n * 100) }
export const parseList = (raw: string) => [...new Set(raw.split(/[|\n]/).map(x => x.trim().slice(0, 120)).filter(Boolean))]
export const optionsText = (options: Option) => Object.entries(options).map(([k, v]) => `${k}: ${v}`).join(' | ')
const parseOptions = (raw: string): Option | null => { const pairs = parseList(raw).map(p => [p.slice(0, p.indexOf(':')).trim(), p.slice(p.indexOf(':') + 1).trim()]); return pairs.length && pairs.every(([k, v]) => k && v) && new Set(pairs.map(p => p[0])).size === pairs.length ? Object.fromEntries(pairs) : null }

// What Excel makes of a long number.
const SHORTENED = /^\d(\.\d+)?E\+?\d+$/i
function readCell(kind: Kind, raw: string, name: string): { value: Value } | { problem: Problem } {
  const wrong = (key: MessageKey) => ({ problem: { key, vars: { column: name, value: raw.slice(0, 60) } } })
  const text = raw.replace(/^'(?=[=+\-@])/, '') // some programs guard text that starts like a formula
  if (kind === 'codes') { const codes = parseCodes(text); return codes.some(c => SHORTENED.test(c.code)) ? wrong('import.err.longNumber') : { value: codes } }
  if (kind === 'code') return SHORTENED.test(text) ? wrong('import.err.longNumber') : { value: text }
  if (kind === 'money') { const v = parseMoney(raw); return v === null ? wrong('import.err.money') : { value: v } }
  if (kind === 'number') { const v = decimal(raw); return v === null ? wrong('import.err.number') : { value: v } }
  if (kind === 'bool') { const v = fold(raw); return words('common.yes').includes(v) || ['y', 'true', '1'].includes(v) ? { value: true } : words('common.no').includes(v) || ['n', 'false', '0'].includes(v) ? { value: false } : wrong('import.err.bool') }
  if (kind === 'status') { const v = PRODUCT_STATUSES.find(s => s === raw.toUpperCase() || words(`products.status.${s}`).includes(fold(raw))); return v ? { value: v } : wrong('import.err.status') }
  if (kind === 'measure') { const v = MEASURES.find(m => m === raw.toUpperCase() || words(`measure.name.${m}`).includes(fold(raw)) || words(`measure.${m}`).includes(fold(raw))); return v ? { value: v } : wrong('measure.err.unknown') }
  if (kind === 'list') return { value: parseList(raw) }
  if (kind === 'options') { const v = parseOptions(raw); return v ? { value: v } : wrong('import.err.options') }
  return { value: text }
}
// A custom field's cell, as its page would send it.
function readField(type: string, raw: string): string {
  if (type === 'boolean') { const cell = readCell('bool', raw, ''); return 'value' in cell ? String(cell.value) : raw }
  if (type === 'number_decimal') { const negative = /^\s*-/.test(raw), n = decimal(raw.replace('-', '')); return n === null ? raw : `${negative ? '-' : ''}${n}` }
  // Excel turns a typed date into the number of days since 1900.
  if (type === 'date' && /^\d{5}$/.test(raw)) return new Date(Date.UTC(1899, 11, 30) + Number(raw) * 86_400_000).toISOString().slice(0, 10)
  return raw
}

export type Row = { line: number; values: Values; fields: Record<string, string>; problems: Problem[] }
export type Sheet = { rows: Row[]; ignored: string[]; stock: boolean }
// Column names are understood in both languages, whichever one the file was made in.
export function readSheet(table: Table, fields: Field[]): Sheet {
  const known = new Map<string, { column?: typeof COLUMNS[number]; field?: Field }>()
  for (const l of LOCALES) for (const f of fields) known.set(fold(translator(messagesFor(l))('import.col.field', { name: f.name })), { field: f })
  for (const c of COLUMNS) for (const name of [...words(c.label), ...c.aliases]) known.set(fold(name), { column: c })
  const used = new Set<unknown>(), ignored: string[] = []
  const heads = table.headers.map(h => {
    const hit = h ? known.get(fold(h)) : undefined, what = hit?.column ?? hit?.field
    if (!what || used.has(what)) { if (h) ignored.push(h); return null }
    used.add(what); return hit!
  })
  if (!used.has(COLUMNS[0])) throw new UserError('import.err.noSku')
  return {
    ignored: ignored.filter(h => !STOCK_WORDS.includes(fold(h))), stock: ignored.some(h => STOCK_WORDS.includes(fold(h))),
    rows: table.rows.map(({ line, cells }) => {
      const row: Row = { line, values: {}, fields: {}, problems: [] }
      heads.forEach((head, i) => {
        const raw = cells[i]
        if (!head || !raw) return
        if (head.field) { row.fields[head.field.id] = readField(head.field.type, raw); return }
        const cell = readCell(head.column!.kind, raw, table.headers[i])
        if ('value' in cell) row.values[head.column!.key] = cell.value; else row.problems.push(cell.problem)
      })
      return row
    }),
  }
}

export type Mode = 'all' | 'new' | 'update'
export type Options = { mode: Mode; asDraft: boolean; newCategories: boolean }
type StoredVariant = { id: string; name: string; sku: string; barcode: string | null; optionJson: string; price: number | null; compareAtPrice: number | null; costPrice: number | null }
export type Stored = Omit<ProductInput, 'photos' | 'tags' | 'categoryIds' | 'fields' | 'variants' | 'packs' | 'codes'> & { id: string; updatedAt: Date; images: { url: string }[]; tags: { value: string }[]; collections: { collectionId: string }[]; metafields: { definitionId: string; value: string }[]; variants: StoredVariant[]; codes: StoredCode[]; packs: { name: string }[] }
export type Catalog = { products: Stored[]; categories: CategoryRow[]; taxes: { id: string; name: string | null }[]; fields: Field[]; owners: { code: string; productId: string; name: string }[] }
// A category to be made has its name in place of an id until it is saved.
// Followed by its path, folded.
export const NEW_CATEGORY = 'new:'
export type Save = { before: Stored | null; next: ProductInput }
export type Plan = { entries: Entry[]; saves: Save[]; newCategories: string[] }

const same = (a: unknown[], b: unknown[]) => a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
type Coded = { sku: string; barcode: string | null; codes?: { code: string }[] }
const codesOf = (p: Coded & { variants: Coded[] }) => new Set([p, ...p.variants].flatMap(x => [x.sku, x.barcode ?? '', ...(x.codes ?? []).map(c => c.code)]).filter(Boolean))
const yesNo = (v: unknown): Shown => ({ key: v ? 'common.yes' : 'common.no' })
const money = (v: unknown): Shown => (v === null || v === undefined ? null : { cents: v as number })
const text = (v: unknown): Shown => { const s = String(v ?? '').replace(/\s+/g, ' '); return s ? s.length > 80 ? `${s.slice(0, 77)}...` : s : null }

export function planImport(sheet: Sheet, catalog: Catalog, options: Options): Plan {
  const bySku = new Map(catalog.products.map(p => [p.sku, p])), variantHome = new Map(catalog.products.flatMap(p => p.variants.map(v => [v.sku, p] as const)))
  // A category by its path (Suit > Tuxedo), or by its name alone when only one has it.
  const tree = categoryTree(catalog.categories), categoryNames = new Map(tree.map(c => [c.id, c.path])), paths = new Map(tree.map(c => [fold(c.path), c.id])), named = (name: string) => { const all = tree.filter(c => fold(c.name) === fold(name)); return all.length === 1 ? all[0].id : undefined }
  const asPath = (raw: string) => raw.split(INSIDE.trim()).map(x => x.trim()).filter(Boolean), categoryId = (raw: string) => paths.get(fold(asPath(raw).join(INSIDE))) ?? named(raw)
  const steps = (raw: string) => asPath(raw).map((_, i, parts) => parts.slice(0, i + 1).join(INSIDE))
  const fieldNames = new Map(catalog.fields.map(f => [f.id, f.name]))
  type Group = { before?: Stored; row?: Row; entry?: Entry; variants: { row: Row; entry: Entry }[] }
  const groups = new Map<string, Group>(), entries: Entry[] = [], seen = new Set<string>()
  const group = (sku: string) => { let g = groups.get(sku); if (!g) groups.set(sku, g = { before: bySku.get(sku), variants: [] }); return g }

  for (const row of sheet.rows) {
    const v = row.values, sku = String(v.sku ?? ''), home = bySku.has(sku) ? undefined : variantHome.get(sku)
    // A price list with only SKU and Price has sizes in it too: a known size's SKU finds its product by itself.
    const parent = String(v.variantOf ?? '') || home?.sku || ''
    const entry: Entry = { line: row.line, sku, name: String(v.name ?? ''), variant: parent ? '' : null, action: 'same', changes: [], notes: [], problems: [...row.problems] }
    entries.push(entry)
    if (!sku) { entry.problems.push({ key: 'import.err.sku' }); continue }
    if (seen.has(sku)) { entry.problems.push({ key: 'import.err.skuTwice', vars: { sku } }); continue }
    seen.add(sku)
    if (parent) {
      if (parent === sku || bySku.has(sku)) { entry.problems.push({ key: 'import.err.isProduct', vars: { sku } }); continue }
      if (home && home.sku !== parent) { entry.problems.push({ key: 'import.err.otherProduct', vars: { sku, other: home.name } }); continue }
      group(parent).variants.push({ row, entry })
      const extra = COLUMNS.filter(c => v[c.key] !== undefined && !['sku', 'variantOf', 'name'].includes(c.key) && !VARIANT_KEYS.includes(c.key))
      if (extra.length || Object.keys(row.fields).length) entry.notes.push({ key: 'import.note.variantOnly' })
    } else Object.assign(group(sku), { row, entry })
  }

  const planned: { g: Group; before: Stored | null; next: ProductInput; all: Entry[] }[] = [], wanted = new Map<string, string>()
  for (const [sku, g] of groups) {
    const { before, row, entry } = g, all = [...(entry ? [entry] : []), ...g.variants.map(x => x.entry)], v = row?.values ?? {}
    const name = String(v.name ?? before?.name ?? '')
    for (const e of all) e.name = name || e.name
    if (!before && !row) { for (const e of all) e.problems.push({ key: 'import.err.noParent', vars: { sku } }); continue }
    if (options.mode === 'new' ? before : options.mode === 'update' && !before) {
      for (const e of all) if (!e.problems.length) { e.action = 'skip'; e.notes = [{ key: before ? 'import.note.exists' : 'import.note.unknown' }] }
      continue
    }
    const ids: string[] = []
    for (const c of (v.categories as string[] | undefined) ?? []) {
      const id = categoryId(c)
      if (id) ids.push(...withAbove(catalog.categories, [id]))
      else if (options.newCategories && asPath(c).length && asPath(c).length <= CATEGORY_DEPTH) ids.push(...steps(c).map(path => paths.get(fold(path)) ?? `${NEW_CATEGORY}${fold(path)}`))
      else entry!.problems.push({ key: 'import.err.category', vars: { name: c } })
    }
    if (!before) { if (!name) entry!.problems.push({ key: 'products.err.name' }); if (v.basePrice === undefined && !row!.problems.length) entry!.problems.push({ key: 'import.err.price' }) }
    // A tax by its name, or yes and no as files said it before there was a list.
    let taxId = before?.taxId ?? null
    if (v.taxId !== undefined) {
      const wanted = fold(String(v.taxId)), said = readCell('bool', String(v.taxId), ''), tax = catalog.taxes.find(x => (x.name ? [fold(x.name)] : words(x.id === EXEMPT ? 'taxes.exempt' : 'taxes.vat')).includes(wanted))
      if (tax) taxId = tax.id
      else if ('value' in said) taxId = !said.value ? EXEMPT : taxId === EXEMPT ? VAT : taxId
      else entry!.problems.push({ key: 'import.err.tax', vars: { name: String(v.taxId).slice(0, 60) } })
    }
    if (v.weightUnit !== undefined && !WEIGHT_UNITS.some(u => u === String(v.weightUnit).toLowerCase())) entry!.problems.push({ key: 'import.err.unit', vars: { units: WEIGHT_UNITS.join(', ') } })
    const variants = (before?.variants ?? []).map(x => ({ ...x, id: x.id as string | null, codes: codesFor(before!.codes, x.id), options: parseOptionJson(x.optionJson) }))
    for (const { row: r, entry: e } of g.variants) {
      const own = r.values, old = variants.find(x => x.sku === e.sku)
      if (!old && !own.options) { if (!r.problems.length) e.problems.push({ key: 'import.err.newOptions' }); continue }
      const x = old ?? { id: null, name: '', sku: e.sku, barcode: null, codes: [], optionJson: '', price: null, compareAtPrice: null, costPrice: null, options: {} }
      if (own.options) x.options = own.options as Option
      if (own.basePrice !== undefined) x.price = own.basePrice as number
      if (own.compareAtPrice !== undefined) x.compareAtPrice = own.compareAtPrice as number
      if (own.costPrice !== undefined) x.costPrice = own.costPrice as number
      if (own.barcode !== undefined) x.barcode = String(own.barcode)
      if (own.codes !== undefined) x.codes = own.codes as ItemCode[]
      if (!old) variants.push(x)
    }
    if (all.some(e => e.problems.length)) continue
    const { sku: _s, variantOf: _v, categories: _c, options: _o, ...plain } = v
    const fields = { ...Object.fromEntries((before?.metafields ?? []).map(m => [m.definitionId, m.value])), ...row?.fields }
    let next: ProductInput
    try {
      next = readProduct({
        ...(before ?? { trackInventory: true, requiresShipping: true, continueSellingWhenOutOfStock: false }), ...plain, taxId, sku, variants, codes: v.codes ?? codesFor(before?.codes ?? [], null),
        // Only their names, for the barcodes on them: the file never changes a pack.
        packs: before?.packs.map(k => ({ name: k.name, size: 2 })),
        status: before ? v.status ?? before.status : options.asDraft ? 'DRAFT' : v.status ?? 'DRAFT', weightUnit: v.weightUnit === undefined ? before?.weightUnit : String(v.weightUnit).toLowerCase(),
        photos: before?.images.map(i => i.url), tags: v.tags ?? before?.tags.map(t => t.value), categoryIds: [], fields: Object.entries(fields).map(([definitionId, value]) => ({ definitionId, value })),
      })
      next.categoryIds = v.categories ? [...new Set(ids)] : before?.collections.map(c => c.collectionId) ?? []
      for (const f of next.fields) if (row?.fields[f.definitionId] !== undefined) f.value = cleanField(catalog.fields.find(d => d.id === f.definitionId)!, f.value)
    } catch (e) {
      if (!(e instanceof UserError)) throw e
      all[0].problems.push({ key: e.key, vars: e.vars }); continue
    }
    if (!before && options.asDraft && v.status && v.status !== 'DRAFT') entry!.notes.push({ key: 'import.note.draft' })
    planned.push({ g, before: before ?? null, next, all })
    for (const c of (v.categories as string[] | undefined) ?? []) if (!categoryId(c)) for (const path of steps(c)) if (!paths.has(fold(path)) && !wanted.has(fold(path))) wanted.set(fold(path), path)
  }

  // One code, one item, across the file and everything already saved. Only codes this file adds are checked, so an old
  // clash never blocks an unrelated change.
  const inFile = new Map<string, number[]>(), ids = new Set(planned.flatMap(p => (p.before ? [p.before.id] : [])))
  planned.forEach((p, i) => { for (const code of codesOf(p.next)) inFile.set(code, [...(inFile.get(code) ?? []), i]) })
  const elsewhere = new Map(catalog.owners.filter(o => !ids.has(o.productId)).map(o => [o.code, o.name]))
  planned.forEach((p, i) => {
    const had = p.before ? codesOf(p.before) : new Set<string>()
    for (const code of codesOf(p.next)) {
      if (had.has(code)) continue
      const other = inFile.get(code)!.find(n => n !== i), name = other === undefined ? elsewhere.get(code) : planned[other].next.name
      if (name === undefined) continue
      const variant = p.next.variants.find(x => x.sku === code || x.barcode === code || x.codes.some(c => c.code === code)), at = p.g.variants.find(x => x.entry.sku === variant?.sku)?.entry ?? p.all[0]
      at.problems.push({ key: 'products.err.codeTaken', vars: { code, name } })
    }
  })

  const saves: Save[] = []
  for (const { g, before, next, all } of planned) {
    if (g.entry) {
      const e = g.entry, old = before as Record<string, unknown> | null, changed = (label: MessageKey, show: (x: unknown) => Shown, was: unknown, now: unknown) => { if ((was ?? null) !== (now ?? null)) e.changes.push({ label, from: old ? show(was) : null, to: show(now) }) }
      if (!before) {
        e.changes.push({ label: 'products.price', from: null, to: money(next.basePrice) }, { label: 'common.status', from: null, to: { key: `products.status.${next.status}` } })
      } else for (const c of COLUMNS) {
        if (c.key === 'sku' || c.key === 'variantOf' || c.key === 'options' || c.key === 'categories' || c.key === 'tags' || c.key === 'codes') continue
        changed(c.label, c.kind === 'money' ? money : c.kind === 'bool' ? yesNo : c.kind === 'status' ? x => ({ key: `products.status.${x as ProductInput['status']}` }) : c.kind === 'measure' ? x => ({ key: `measure.name.${x as ProductInput['measure']}` }) : c.kind === 'tax' ? (x: unknown): Shown => { const tax = catalog.taxes.find(r => r.id === (x ?? VAT)); return tax?.name ?? { key: tax?.id === EXEMPT ? 'taxes.exempt' : 'taxes.vat' } } : text, before[c.key], next[c.key])
      }
      const nameOf = (id: string) => categoryNames.get(id) ?? wanted.get(id.slice(NEW_CATEGORY.length)) ?? id
      const lists: [MessageKey, string[], string[]][] = [['products.categories', deepest(catalog.categories, (before?.collections ?? []).map(c => c.collectionId)).map(nameOf), deepest([...catalog.categories, ...[...wanted.keys()].map(k => { const up = k.split(INSIDE).slice(0, -1).join(INSIDE); return { id: `${NEW_CATEGORY}${k}`, name: k, parentId: up ? paths.get(up) ?? `${NEW_CATEGORY}${up}` : null } })], next.categoryIds).map(nameOf)], ['codes.title', codesFor(before?.codes ?? [], null).map(c => codesText([c])), next.codes.map(c => codesText([c]))], ['products.tags', (before?.tags ?? []).map(x => x.value), next.tags]]
      for (const [label, was, now] of lists) if (!same(was, now)) e.changes.push({ label, from: text(was.join(' | ')), to: text(now.join(' | ')) })
      const values = new Map(before?.metafields.map(m => [m.definitionId, m.value]))
      for (const f of next.fields) if (values.get(f.definitionId) !== f.value) e.changes.push({ label: 'import.col.field', vars: { name: fieldNames.get(f.definitionId) ?? '' }, from: text(values.get(f.definitionId)), to: text(f.value) })
      e.action = !before ? 'create' : e.changes.length ? 'update' : 'same'
    }
    for (const { entry: e } of g.variants) {
      const now = next.variants.find(x => x.sku === e.sku)!, was = before?.variants.find(x => x.sku === e.sku)
      e.variant = now.name
      if (!was || optionKey(parseOptionJson(was.optionJson)) !== optionKey(now.options)) e.changes.push({ label: 'import.col.options', from: was ? text(optionsText(parseOptionJson(was.optionJson))) : null, to: text(optionsText(now.options)) })
      if ((was?.price ?? null) !== now.price) e.changes.push({ label: 'products.price', from: money(was?.price), to: money(now.price) })
      if ((was?.compareAtPrice ?? null) !== now.compareAtPrice) e.changes.push({ label: 'products.compareAt', from: money(was?.compareAtPrice), to: money(now.compareAtPrice) })
      if ((was?.barcode ?? null) !== now.barcode) e.changes.push({ label: 'products.barcode', from: text(was?.barcode), to: text(now.barcode) })
      const had = codesText(was ? codesFor(before!.codes, was.id) : []), has = codesText(now.codes)
      if (had !== has) e.changes.push({ label: 'codes.title', from: text(had), to: text(has) })
      e.action = !was ? 'create' : e.changes.length ? 'update' : 'same'
    }
    if (all.some(e => e.action !== 'same')) saves.push({ before, next })
  }
  for (const e of entries) if (e.problems.length) { e.action = 'problem'; e.changes = [] }
  return { entries, saves, newCategories: [...wanted.values()] }
}
function cleanField(field: Field, value: string) { return cleanFieldValue(field.type, field.name, value) }
export const summary = (entries: Entry[]) => entries.reduce((n, e) => ({ ...n, [e.action]: n[e.action] + 1 }), { create: 0, update: 0, same: 0, skip: 0, problem: 0 } as Record<Action, number>)
