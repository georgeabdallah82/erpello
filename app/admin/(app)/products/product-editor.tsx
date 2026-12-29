'use client'
import { ArrowUp, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { Confirm } from '@/components/confirm'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useFeature } from '@/components/features'
import { useSend } from '@/components/use-send'
import { gtinTypo } from '@/lib/barcode-codes'
import { below, withAbove, type Category } from '@/lib/category-tree'
import type { MessageKey } from '@/lib/i18n'
import { VAT, taxLabel, taxesToChoose, type TaxRow } from '@/lib/lists'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { MAX_PHOTOS, MAX_VARIANTS, PRODUCT_STATUSES, WEIGHT_UNITS, type ProductStatus } from '@/lib/product-input'
import { MEASURES, per, qty, scaleOf, type Measure } from '@/lib/measures'
import { MAX_CODES } from '@/lib/item-codes'
import { codeIn, listOf, type OptionList } from '@/lib/option-lists'
import { MAX_PACKS } from '@/lib/packs'
import { optionCombinations, parseOptionValues, planVariants, type Option } from '@/lib/variant-plan'
import { shrinkPhoto } from './shrink-photo'

// `key`: what a barcode points to, also before a size is saved or while a pack's name is being typed.
type Variant = { key: string; id: string | null; name: string; sku: string; suffix?: string; barcode: string; optionJson: string; options: Option; price: number | null; compareAtPrice: number | null; costPrice: number | null }
type Form = {
  id: string; updatedAt: string; name: string; sku: string; measure: Measure; barcode: string; description: string; brand: string; vendor: string; productType: string; basePrice: number | null; compareAtPrice: number | null; costPrice: number | null
  status: ProductStatus; weight: number | null; weightUnit: string; taxId: string; trackInventory: boolean; serials: boolean; continueSellingWhenOutOfStock: boolean; requiresShipping: boolean
  photos: string[]; tags: string; categoryIds: string[]; fields: Record<string, string>; variants: Variant[]; packs: { key: string; name: string; size: number | null }[]
  codes: { key: string; code: string; of: string; on: string }[]
}
const EMPTY: Form = { id: '', updatedAt: '', name: '', sku: '', measure: 'PIECE', barcode: '', description: '', brand: '', vendor: '', productType: '', basePrice: null, compareAtPrice: null, costPrice: null, status: 'ACTIVE', weight: null, weightUnit: 'kg', taxId: VAT, trackInventory: true, serials: false, continueSellingWhenOutOfStock: false, requiresShipping: true, photos: [], tags: '', categoryIds: [], fields: {}, variants: [], packs: [], codes: [] }
const optionsOf = (variants: Variant[]) => { const names = [...new Set(variants.flatMap(v => Object.keys(v.options)))]; return (names.length ? names.map(name => ({ name, values: [...new Set(variants.map(v => v.options[name]).filter(Boolean))].join(', ') })) : [{ name: '', values: '' }]) as { name: string; values: string; list?: string }[] }
type Ask = { title: string; body: string; action: string; yes: () => void } | null

// The parts of the form. All stay on the page, so nothing typed is lost by looking at another.
const TABS = { main: 'products.tab.main', sizes: 'products.options', units: 'products.tab.units', more: 'products.tab.more' } as const satisfies Record<string, MessageKey>
type Tab = keyof typeof TABS
type Note = { ok: boolean; text: string } | null
type Props = { initial: Form | null; canEdit: boolean; seesStock?: boolean; used?: boolean; taxes: TaxRow[]; categories: Category[]; lists: OptionList[]; fields: { id: string; name: string; type: string }[]; vendors: string[]; brands: string[] }
// A saved product fills the form anew. What was said about the save is kept outside it, or it would be gone at once.
export function ProductEditor(props: Props) {
  const [note, setNote] = useState<Note>(null), [tab, setTab] = useState<Tab>('main'), [round, setRound] = useState(0)
  return <Editor key={`${props.initial?.updatedAt}:${round}`} {...props} note={note} setNote={setNote} tab={tab} setTab={setTab} again={() => { setTab('main'); setRound(round + 1) }} />
}
type Part = { note: Note; setNote: (note: Note) => void; tab: Tab; setTab: (tab: Tab) => void; again: () => void }
function Editor({ initial, canEdit, seesStock, used, taxes, categories, lists, fields, vendors, brands, note, setNote, tab, setTab, again }: Props & Part) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), creating = !initial
  // What a product already has stays in sight, also when the company no longer has that part.
  const hasSizes = useFeature('sizes') || !!initial?.variants.length, hasFields = useFeature('customFields'), hasSerials = useFeature('serials') || !!initial?.serials
  const [form, setForm] = useState<Form>(initial ?? EMPTY), [options, setOptions] = useState(() => optionsOf(form.variants)), [dirty, setDirty] = useState(false)
  const [ask, setAsk] = useState<Ask>(null), [uploading, setUploading] = useState(false), [find, setFind] = useState(''), [newCode, setNewCode] = useState(''), [giving, setGiving] = useState(creating)
  const file = useRef<HTMLInputElement>(null)
  useLeaveGuard(dirty)
  const set = (change: Partial<Form>) => { setForm(f => ({ ...f, ...change })); setDirty(true); setNote(null) }
  const setVariant = (i: number, change: Partial<Variant>) => set({ variants: form.variants.map((v, n) => n === i ? { ...v, ...change } : v) })
  const setPack = (i: number, change: Partial<Form['packs'][number]>) => set({ packs: form.packs.map((p, n) => n === i ? { ...p, ...change } : p) })
  const setCode = (key: string, change: Partial<Form['codes'][number]>) => set({ codes: form.codes.map(c => c.key === key ? { ...c, ...change } : c) })
  const addCode = () => { const key = crypto.randomUUID(); setNewCode(key); set({ codes: [...form.codes, { key, code: '', of: '', on: '' }] }) }
  // The number typed for a pack stays as typed: 25 is then 25 kg.
  const countIn = (measure: Measure) => set({ measure, packs: form.packs.map(p => ({ ...p, size: p.size === null ? null : Math.round(p.size / scaleOf(form.measure) * scaleOf(measure)) })) })
  const bad = (text: string | undefined) => { if (text) setNote({ ok: false, text }) }

  const input = (key: 'name' | 'sku' | 'barcode' | 'brand' | 'vendor' | 'productType' | 'tags', label: MessageKey, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: React.ReactNode) =>
    <div className="field"><label htmlFor={key}>{t(label)}</label><input id={key} value={form[key]} disabled={!canEdit} onChange={e => set({ [key]: e.target.value })} {...extra} />{hint && <small>{hint}</small>}</div>
  const forOne = per(t, form.measure)
  const money = (key: 'basePrice' | 'compareAtPrice' | 'costPrice', label: MessageKey, hint?: string) =>
    <div className="field"><label htmlFor={key}>{t(label)}</label><MoneyInput id={key} cents={form[key]} disabled={!canEdit} onCents={cents => set({ [key]: cents })} />{(hint || forOne) && <small>{forOne && <strong>{`${forOne}. `}</strong>}{hint}</small>}</div>
  const tick = (key: 'trackInventory' | 'serials' | 'continueSellingWhenOutOfStock' | 'requiresShipping', label: MessageKey, hint?: MessageKey) =>
    <label className="tick"><input type="checkbox" checked={form[key]} disabled={!canEdit} onChange={e => set({ [key]: e.target.checked })} /><span>{t(label)}{hint && <small>{t(hint)}</small>}</span></label>

  async function addPhotos(files: File[]) {
    setUploading(true); setNote(null)
    try {
      for (const picked of files.slice(0, MAX_PHOTOS - form.photos.length)) {
        const res = await run('/api/admin/products/photos', 'POST', await shrinkPhoto(picked))
        if (!res.ok) return bad(res.error)
        setForm(f => ({ ...f, photos: [...f.photos, res.data.path] })); setDirty(true)
      }
    } finally { setUploading(false) }
  }
  // What each choice adds to the SKU, when all of them come from the company's lists.
  const chosen = options.map(o => { const values = parseOptionValues(o.values), list = listOf(lists, o.name, values, o.list); return { ...o, list, picked: values } })
  const suffixOf = (own: Option) => { const parts = Object.entries(own).map(([name, value]) => { const list = chosen.find(o => o.name.trim() === name)?.list; return list ? codeIn(list, value) : '' }); return parts.every(Boolean) ? parts.join('-') : '' }
  const setOption = (i: number, change: Partial<typeof options[number]>) => { setOptions(options.map((x, n) => (n === i ? { ...x, ...change } : x))); setNote(null) }
  function makeVariants() {
    const base = form.sku.trim(), taken = new Set(form.variants.map(v => v.sku.trim().toLowerCase()))
    const plan = planVariants(form.variants, options.map(o => o.name), options.map(o => parseOptionValues(o.values)), form.sku, ({ name, options: own }, free): Variant => {
      const suffix = suffixOf(own), sku = suffix && !taken.has(`${base}-${suffix}`.toLowerCase()) ? `${base}-${suffix}` : free
      taken.add(sku.toLowerCase())
      // Without a SKU of its own yet, the product and its sizes get theirs on saving.
      return { key: crypto.randomUUID(), id: null, name, sku: base ? sku : '', suffix, barcode: '', optionJson: JSON.stringify(own), options: own, price: null, compareAtPrice: null, costPrice: null }
    })
    if (!plan.next.length && !form.variants.length) return bad(t('products.err.options'))
    if (plan.next.length > MAX_VARIANTS) return bad(t('products.err.tooManyVariants', { max: MAX_VARIANTS }))
    const apply = () => { setAsk(null); if (plan.added.length) setGiving(true); set({ variants: plan.next, codes: form.codes.filter(c => !plan.removed.some(v => v.key === c.of)) }) }
    if (plan.removed.length) setAsk({ title: t('products.options.remove'), body: t('products.options.remove.body', { names: plan.removed.map(v => v.name).join(', ') }), action: t('products.options.remove.yes'), yes: apply }); else apply()
  }
  async function save(another = false) {
    const missing = (id: string, text: string) => { setTab('main'); bad(text); setTimeout(() => document.getElementById(id)?.focus()) }
    if (!form.name.trim()) return missing('name', t('products.err.name'))
    if (form.basePrice === null) return missing('basePrice', t('products.err.price'))
    const codes = (of: string) => form.codes.filter(c => (form.variants.some(v => v.key === c.of) ? c.of : '') === of).map(c => ({ code: c.code, pack: form.packs.find(p => p.key === c.on)?.name ?? null }))
    const body = { ...form, give: true, barcodes: giving, codes: codes(''), variants: form.variants.map(v => ({ ...v, codes: codes(v.key) })), tags: parseOptionValues(form.tags), fields: Object.entries(form.fields).map(([definitionId, value]) => ({ definitionId, value })) }
    const res = await run(creating ? '/api/admin/products' : `/api/admin/products/${form.id}`, creating ? 'POST' : 'PATCH', body)
    if (!res.ok) return bad(res.error)
    setDirty(false); setNote({ ok: true, text: another ? t('products.saved.as', { name: form.name.trim(), sku: res.data.sku }) : t('common.saved') })
    if (another) return again()
    if (creating) router.replace(`/admin/products/${res.data.id}`)
    router.refresh()
  }
  async function duplicate() { const res = await run(`/api/admin/products/${form.id}/duplicate`, 'POST'); if (res.ok) router.push(`/admin/products/${res.data.id}`); else bad(res.error) }
  async function remove() { const res = await run(`/api/admin/products/${form.id}`, 'DELETE'); setAsk(null); if (!res.ok) return bad(res.error); setDirty(false); router.push('/admin/products'); router.refresh() }

  const profit = form.basePrice && form.costPrice ? form.basePrice - form.costPrice : null
  const making = optionCombinations(options.map(o => o.name), options.map(o => parseOptionValues(o.values))).length
  const shown = categories.filter(c => c.name.toLowerCase().includes(find.trim().toLowerCase()))
  return <form className="stack" noValidate onSubmit={e => { e.preventDefault(); void save() }}>
    <div className="page-head"><h1>{creating ? t('products.add') : <bdi>{initial.name}</bdi>}</h1>{!creating && <div className="row">{seesStock && initial.trackInventory && <Link className="btn" href={`/admin/stock/${initial.id}`}>{t('page.stock')}</Link>}{canEdit && <>
      <button type="button" className="btn" disabled={busy || dirty} title={dirty ? t('products.saveFirst') : undefined} onClick={duplicate}>{t('products.duplicate')}</button>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setAsk({ title: t('products.delete.one', { name: initial.name }), body: t('products.delete.body'), action: t('common.delete'), yes: remove })}>{t('common.delete')}</button></>}</div>}</div>
    {!canEdit && <p className="note">{t('products.readOnly')}</p>}
    <div className="sectioned"><div className="sections" role="tablist" aria-label={t('products.sections')}>{(Object.keys(TABS) as Tab[]).filter(k => k !== 'sizes' || hasSizes).map(k => <button type="button" role="tab" key={k} id={`tab-${k}`} aria-controls={`panel-${k}`} aria-selected={tab === k} onClick={() => setTab(k)}>{t(TABS[k])}{k === 'sizes' && form.variants.length > 0 && <span className="muted">{form.variants.length}</span>}</button>)}</div><div className="stack">
    <div className="panel" role="tabpanel" id="panel-main" aria-labelledby="tab-main" hidden={tab !== 'main'}>
    <div className="editor"><div>
    <section className="card"><h2>{t('products.details')}</h2>
      <div className="grid2">{input('name', 'common.name', { required: true, maxLength: 200, dir: 'auto' })}
        {input('sku', 'products.sku', { maxLength: 120, className: 'ltr', placeholder: canEdit ? t('products.given') : undefined }, t('products.sku.auto'))}{input('barcode', 'products.barcode', { maxLength: 120, className: 'ltr', placeholder: giving && !form.variants.length ? t('products.given') : undefined }, gtinTypo(form.barcode) ? t('products.barcode.typo') : undefined)}
        <div className="field"><label htmlFor="measure">{t('measure.by')}</label><select id="measure" value={form.measure} disabled={!canEdit || used} onChange={e => countIn(e.target.value as Measure)}>{MEASURES.map(m => <option key={m} value={m}>{t(`measure.name.${m}`)}</option>)}</select><small>{t(used ? 'measure.used' : 'measure.by.hint')}</small></div></div>
      {canEdit && !form.variants.length && !form.barcode.trim() && <label className="tick"><input type="checkbox" checked={giving} onChange={e => { setGiving(e.target.checked); setDirty(true) }} /><span>{t('products.autoBarcode')}<small>{t('products.autoBarcode.hint')}</small></span></label>}
      <div className="field"><label htmlFor="description">{t('products.description')}</label><textarea id="description" dir="auto" maxLength={20000} value={form.description} disabled={!canEdit} onChange={e => set({ description: e.target.value })} /></div>
    </section>
    <section className="card"><h2>{t('products.prices')}</h2>
      <div className="grid2">{money('basePrice', 'products.price')}{money('compareAtPrice', 'products.compareAt', t('products.compareAt.hint'))}{canEdit && money('costPrice', 'products.cost', t('products.cost.hint'))}</div>
      {profit !== null && <p className={profit < 0 ? 'note note-bad' : 'muted'}>{t(profit < 0 ? 'products.loss' : 'products.profit', { amount: formatMoney(Math.abs(profit), locale), percent: Math.round(Math.abs(profit) / form.basePrice! * 100) })}</p>}
      <div className="field"><label htmlFor="tax">{t('import.col.tax')}</label><select id="tax" value={form.taxId} disabled={!canEdit} onChange={e => set({ taxId: e.target.value })}>{taxesToChoose(taxes, form.taxId).map(x => <option key={x.id} value={x.id}>{taxLabel(t, x)}</option>)}</select></div>
    </section>
    <section className="card"><h2>{t('products.photos')}</h2>
      {form.photos.length > 0 && <ul className="photos">{form.photos.map((path, i) => <li key={path}><img src={`/api/files/${path}`} alt={t('products.photo', { n: i + 1 })} />{canEdit && <div className="row">
        {i > 0 && <button type="button" className="btn btn-small" aria-label={t('products.photo.first', { n: i + 1 })} onClick={() => set({ photos: [path, ...form.photos.filter(p => p !== path)] })}><ArrowUp size={16} aria-hidden="true" /></button>}
        <button type="button" className="btn btn-small btn-danger" aria-label={t('products.photo.remove', { n: i + 1 })} onClick={() => set({ photos: form.photos.filter(p => p !== path) })}><X size={16} aria-hidden="true" /></button></div>}</li>)}</ul>}
      {canEdit ? <div className="row"><button type="button" className="btn" disabled={busy || uploading || form.photos.length >= MAX_PHOTOS} onClick={() => file.current?.click()}>{t(uploading ? 'products.photo.adding' : 'products.photo.add')}</button><small className="muted">{t('products.photo.hint')}</small>
        <input ref={file} type="file" hidden multiple aria-label={t('products.photo.add')} accept="image/png,image/jpeg,image/webp" onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void addPhotos(files) }} /></div> : !form.photos.length && <p className="muted">{t('common.none')}</p>}
    </section>
    </div><div>
    <section className="card"><h2>{t('common.status')}</h2><div className="field"><select id="status" aria-label={t('common.status')} value={form.status} disabled={!canEdit} onChange={e => set({ status: e.target.value as ProductStatus })}>{PRODUCT_STATUSES.map(s => <option key={s} value={s}>{t(`products.status.${s}`)}</option>)}</select><small>{t('products.status.hint')}</small></div></section>
    <section className="card"><h2>{t('products.organise')}</h2>
      <fieldset className="stack plain"><legend className="label">{t('products.categories')}</legend>
        {categories.length > 12 && <input className="find" aria-label={t('products.categories.find')} placeholder={t('products.categories.find')} value={find} onChange={e => setFind(e.target.value)} />}
        {categories.length ? <div className="ticks ticks-tree">{shown.map(c => <label className="tick" key={c.id} style={{ paddingInlineStart: c.depth * 22 }}><input type="checkbox" checked={form.categoryIds.includes(c.id)} disabled={!canEdit} onChange={e => set({ categoryIds: e.target.checked ? withAbove(categories, [...form.categoryIds, c.id]) : form.categoryIds.filter(x => x !== c.id && !below(categories, c.id).includes(x)) })} /><span><bdi>{c.name}</bdi></span></label>)}</div> : <p className="muted">{t('products.categories.none')}</p>}</fieldset>
      {input('brand', 'products.brand', { maxLength: 160, list: 'brands', dir: 'auto' })}{input('vendor', 'products.vendor', { maxLength: 160, list: 'vendors', dir: 'auto' }, t('products.vendor.hint'))}<datalist id="brands">{brands.map(b => <option key={b} value={b} />)}</datalist><datalist id="vendors">{vendors.map(v => <option key={v} value={v} />)}</datalist>
    </section>
    </div></div>
    </div>
    <div className="panel" role="tabpanel" id="panel-sizes" aria-labelledby="tab-sizes" hidden={tab !== 'sizes'}>
    <section className="card sizes"><h2>{t('products.options')}</h2><p className="muted">{t('products.options.intro')}</p>
      {canEdit && <>{chosen.map((o, i) => <div className="option" key={i}>
        {lists.length > 0 && <div className="field"><label htmlFor={`list-${i}`}>{t('products.option.list', { n: i + 1 })}</label><select id={`list-${i}`} value={o.list?.id ?? ''} onChange={e => { const list = lists.find(l => l.id === e.target.value); setOption(i, list ? { list: list.id, name: list.option, values: list.values.map(v => v.name).join(', ') } : { list: 'typed' }) }}><option value="">{t('products.option.typed')}</option>{lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
        {o.list ? <div className="field"><span className="label">{t('products.option.pick')}</span><div className="picks" role="group" aria-label={`${o.name}: ${t('products.option.pick')}`}>{o.list.values.map(v => { const on = o.picked.some(x => x.toLowerCase() === v.name.toLowerCase()); return <button type="button" key={v.name} aria-pressed={on} onClick={() => setOption(i, { list: o.list!.id, values: o.list!.values.filter(x => (x.name === v.name ? !on : o.picked.some(p => p.toLowerCase() === x.name.toLowerCase()))).map(x => x.name).join(', ') })}><bdi>{v.name}</bdi></button> })}
          <button type="button" className="picks-all" onClick={() => setOption(i, { list: o.list!.id, values: o.picked.length ? '' : o.list!.values.map(v => v.name).join(', ') })}>{t(o.picked.length ? 'products.option.none' : 'products.option.all')}</button></div></div>
          : <div className="grid2"><div className="field"><label htmlFor={`option-${i}`}>{t('products.option', { n: i + 1 })}</label><input dir="auto" id={`option-${i}`} value={o.name} maxLength={60} placeholder={t('products.option.example')} onChange={e => setOption(i, { name: e.target.value })} /></div>
            <div className="field"><label htmlFor={`values-${i}`}>{t('products.option.values', { n: i + 1 })}</label><input dir="auto" id={`values-${i}`} value={o.values} placeholder={t('products.option.values.example')} onChange={e => setOption(i, { values: e.target.value })} /></div></div>}</div>)}
        <div className="row"><button type="button" className="btn" onClick={makeVariants}>{t('products.options.make')}</button>{making > 0 && <span className="muted">{t('products.options.count', { count: making })}</span>}{options.length < 3 && <button type="button" className="btn btn-quiet" onClick={() => setOptions([...options, { name: '', values: '' }])}>{t('products.option.add')}</button>}</div></>}
      {canEdit && form.variants.some(v => !v.barcode.trim()) && <label className="tick"><input type="checkbox" checked={giving} onChange={e => { setGiving(e.target.checked); setDirty(true) }} /><span>{t('products.autoBarcode')}<small>{t('products.autoBarcode.hint')}</small></span></label>}
      {form.variants.length > 0 && <div className="table-wrap"><table className="inputs"><thead><tr><th>{t('products.variant')}</th><th>{t('products.sku')}</th><th>{t('products.barcode')}</th><th>{t('products.price')}</th><th>{t('products.compareAt')}</th>{canEdit && <th>{t('products.cost')}</th>}</tr></thead><tbody>{form.variants.map((v, i) => <tr key={v.optionJson}><th scope="row"><bdi>{v.name}</bdi></th>
        <td><input className="ltr" aria-label={`${v.name}: ${t('products.sku')}`} value={v.sku} placeholder={t('products.given')} maxLength={120} disabled={!canEdit} onChange={e => setVariant(i, { sku: e.target.value })} /></td>
        <td><input className="ltr" aria-label={`${v.name}: ${t('products.barcode')}`} value={v.barcode} placeholder={giving ? t('products.given') : undefined} maxLength={120} disabled={!canEdit} onChange={e => setVariant(i, { barcode: e.target.value })} />{gtinTypo(v.barcode) && <small>{t('products.barcode.typo')}</small>}</td>
        <td><MoneyInput aria-label={`${v.name}: ${t('products.price')}`} cents={v.price} disabled={!canEdit} placeholder={form.basePrice === null ? '' : (form.basePrice / 100).toFixed(2)} onCents={price => setVariant(i, { price })} /></td>
        <td><MoneyInput aria-label={`${v.name}: ${t('products.compareAt')}`} cents={v.compareAtPrice} disabled={!canEdit} onCents={compareAtPrice => setVariant(i, { compareAtPrice })} /></td>
        {canEdit && <td><MoneyInput aria-label={`${v.name}: ${t('products.cost')}`} cents={v.costPrice} placeholder={form.costPrice === null ? '' : (form.costPrice / 100).toFixed(2)} onCents={costPrice => setVariant(i, { costPrice })} /></td>}</tr>)}</tbody></table></div>}
      {form.variants.length > 0 && <small className="muted">{t('products.variant.price.hint')}{canEdit && ` ${t('products.variant.cost.hint')}`}</small>}
    </section>
    </div>
    <div className="panel" role="tabpanel" id="panel-units" aria-labelledby="tab-units" hidden={tab !== 'units'}>
    {(canEdit || form.packs.length > 0) && <section className="card"><h2>{t('packs.title')}</h2><p className="muted">{t('packs.intro')}</p>
      {form.packs.map((p, i) => <div className="grid2" key={i}><div className="field"><label htmlFor={`pack-${i}`}>{t('packs.name', { n: i + 1 })}</label><input id={`pack-${i}`} dir="auto" maxLength={40} value={p.name} disabled={!canEdit} placeholder={t('packs.name.example')} onChange={e => setPack(i, { name: e.target.value })} /></div>
        <div className="field"><label htmlFor={`pack-size-${i}`}>{form.measure === 'PIECE' ? t('packs.size', { n: i + 1 }) : t('packs.size.in', { n: i + 1, unit: t(`measure.${form.measure}`) })}</label><div className="row nowrap"><QtyInput measure={form.measure} id={`pack-size-${i}`} value={p.size} disabled={!canEdit} onValue={size => setPack(i, { size })} />{canEdit && <button type="button" className="btn btn-danger" aria-label={t('packs.remove', { n: i + 1 })} onClick={() => set({ packs: form.packs.filter((_, n) => n !== i), codes: form.codes.filter(c => c.on !== p.key) })}><X size={16} aria-hidden="true" /></button>}</div></div></div>)}
      {canEdit && form.packs.length < MAX_PACKS && <div className="row"><button type="button" className="btn" onClick={() => set({ packs: [...form.packs, { key: crypto.randomUUID(), name: '', size: null }] })}>{t('packs.add')}</button></div>}
    </section>}
    {(canEdit || form.codes.length > 0) && <section className="card"><h2>{t('codes.title')}</h2><p className="muted">{t('codes.intro')}</p>
      {form.codes.length > 0 && <div className="table-wrap"><table className="inputs"><thead><tr><th>{t('products.barcode')}</th>{form.variants.length > 0 && <th>{t('products.variant')}</th>}<th>{t('codes.on')}</th>{canEdit && <th aria-label={t('common.delete')} />}</tr></thead><tbody>{form.codes.map((c, i) => <tr key={c.key}>
        <td><input className="ltr barcode" autoFocus={c.key === newCode} aria-label={t('codes.code', { n: i + 1 })} value={c.code} maxLength={120} disabled={!canEdit} onChange={e => setCode(c.key, { code: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (c.code.trim() && i === form.codes.length - 1 && i + 1 < MAX_CODES) addCode() } }} />{gtinTypo(c.code) && <small>{t('products.barcode.typo')}</small>}</td>
        {form.variants.length > 0 && <td><select aria-label={t('codes.size.of', { n: i + 1 })} value={form.variants.some(v => v.key === c.of) ? c.of : ''} disabled={!canEdit} onChange={e => setCode(c.key, { of: e.target.value })}><option value="" disabled>{t('codes.size.choose')}</option>{form.variants.map(v => <option key={v.key} value={v.key}>{v.name}</option>)}</select></td>}
        <td><select aria-label={t('codes.on.of', { n: i + 1 })} value={c.on} disabled={!canEdit} onChange={e => setCode(c.key, { on: e.target.value })}><option value="">{t(form.measure === 'PIECE' ? 'codes.on.piece' : 'codes.on.item')}</option>{form.packs.filter(p => p.name.trim()).map(p => <option key={p.key} value={p.key}>{p.size === null ? p.name : t('packs.of', { name: p.name, size: qty(t, p.size, form.measure) })}</option>)}</select></td>
        {canEdit && <td className="actions"><button type="button" className="btn btn-small btn-danger" aria-label={t('codes.remove', { n: i + 1 })} onClick={() => set({ codes: form.codes.filter(x => x.key !== c.key) })}><X size={16} aria-hidden="true" /></button></td>}</tr>)}</tbody></table></div>}
      {canEdit && form.codes.length < MAX_CODES && <div className="row"><button type="button" className="btn" onClick={addCode}>{t('codes.add')}</button></div>}
    </section>}
    </div>
    <div className="panel" role="tabpanel" id="panel-more" aria-labelledby="tab-more" hidden={tab !== 'more'}>
    <section className="card"><h2>{t('products.selling')}</h2>
      {tick('trackInventory', 'products.track', 'products.track.hint')}{form.trackInventory && form.measure === 'PIECE' && hasSerials && tick('serials', 'products.serials', 'products.serials.hint')}{form.trackInventory && tick('continueSellingWhenOutOfStock', 'products.oversell', 'products.oversell.hint')}{tick('requiresShipping', 'products.ships')}
      <div className="grid2"><div className="field"><label htmlFor="weight">{t('products.weight')}</label><div className="row nowrap"><NumInput id="weight" decimals value={form.weight} disabled={!canEdit} onValue={weight => set({ weight })} /><select aria-label={t('products.weight.unit')} value={form.weightUnit} disabled={!canEdit} onChange={e => set({ weightUnit: e.target.value })}>{WEIGHT_UNITS.map(u => <option key={u} value={u}>{t(`unit.${u}`)}</option>)}</select></div></div></div>
    </section>
    <section className="card"><h2>{t('products.organise')}</h2><div className="grid2">{input('productType', 'products.type', { maxLength: 160, dir: 'auto' })}{input('tags', 'products.tags', { dir: 'auto' }, t('products.tags.hint'))}</div></section>
    {hasFields && fields.length > 0 && <section className="card"><h2>{t('page.fields')}</h2><div className="grid2">{fields.map(f => {
      const id = `field-${f.id}`, common = { id, value: form.fields[f.id] ?? '', disabled: !canEdit, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set({ fields: { ...form.fields, [f.id]: e.target.value } }) }
      return <div className="field" key={f.id}><label htmlFor={id}>{f.name}</label>{f.type === 'boolean' ? <select {...common}><option value="">{t('common.none')}</option><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option></select> : <input {...common} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number_decimal' ? 'decimal' : undefined} className={f.type === 'number_decimal' ? 'ltr' : undefined} maxLength={2000} />}</div>
    })}</div></section>}
    </div>
    </div></div>
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    {canEdit && <div className="save-bar"><button className="btn btn-main" disabled={busy || uploading || (!creating && !dirty)}>{t(busy && !uploading ? 'common.saving' : 'common.save')}</button>{creating && <button type="button" className="btn" disabled={busy || uploading} onClick={() => save(true)}>{t('products.saveNew')}</button>}{dirty && <span className="muted">{t('common.unsaved')}</span>}</div>}
    {ask && <Confirm title={ask.title} body={ask.body} action={ask.action} busy={busy} onYes={ask.yes} onClose={() => setAsk(null)} />}
    {confirm}
  </form>
}
