'use client'
import { Building2, LogOut, Menu, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { SideMenu } from '@/components/shell'
import { LanguageSwitch } from '@/components/language-switch'
import { send, useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { MENU, type MenuItem } from '@/lib/menu'
import { BUSINESSES, BUSINESS_IDS, FEATURES, closedFeatures, featuresOf, isBought, toggleFeature, type BusinessId, type FeatureId } from '@/lib/features'
import { MODULE_IDS, MODULES, toggleModule, type ModuleId } from '@/lib/modules'

type Row = { id: string; name: string; on: boolean; owner: string; people: number; modules: ModuleId[]; off: FeatureId[]; canary: boolean; database: 'current' | 'behind' | 'failed'; added: string }
type Link = { kind: 'join' | 'reset'; name: string; path: string }
const EMPTY = { name: '', ownerName: '', ownerEmail: '', databaseUrl: '', canary: false, modules: [...MODULE_IDS] as ModuleId[], off: [] as FeatureId[] }
type Has = { modules: ModuleId[]; off: FeatureId[] }
// What a client sees, less their home page and own profile.
const AREAS = MENU.filter(a => a.id !== 'home')
const DATABASE_PILL = { current: 'pill pill-ok', behind: 'pill pill-wait', failed: 'pill pill-bad' }

export function Companies({ email, rows, log }: { email: string; rows: Row[]; log: { id: string; what: string; company: string; who: string; when: string }[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend('operator')
  const [adding, setAdding] = useState<typeof EMPTY | null>(null), [linking, setLinking] = useState<Row | null>(null), [turningOff, setTurningOff] = useState<Row | null>(null), [link, setLink] = useState<Link | null>(null), [choosing, setChoosing] = useState<Row | null>(null), [error, setError] = useState('')
  // A module's page belongs to a client, so choosing one asks which.
  const [areaId, setAreaId] = useState(''), [drawer, setDrawer] = useState(false), [going, setGoing] = useState<MenuItem | null>(null), area = AREAS.find(a => a.id === areaId)
  const act = async (url: string, method: string, body: unknown) => {
    setError('')
    const res = await run(url, method, body)
    if (!res.ok) return setError(res.error ?? '')
    setAdding(null); setLinking(null); setTurningOff(null); setChoosing(null)
    if (res.data.path) setLink(res.data)
    router.refresh()
  }
  const text = (key: 'name' | 'ownerName' | 'ownerEmail' | 'databaseUrl', label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <div className="field"><label htmlFor={key}>{label}</label><input id={key} required value={adding![key]} onChange={e => setAdding({ ...adding!, [key]: e.target.value })} {...extra} />{hint && <small>{hint}</small>}</div>
  const open = async (r: Row, href = '/admin') => { setError(''); const res = await run('/api/operator/companies/open', 'POST', { id: r.id }); if (res.ok) window.location.assign(href); else setError(res.error ?? '') }
  // Which modules a client has, and inside each one, which parts of it. A kind of business fills in the boxes; each can still be changed.
  const partsOff = (r: Has) => r.off.filter(f => FEATURES[f].module === 'base' || r.modules.includes(FEATURES[f].module as ModuleId)).length
  const parts = (has: Has, m: ModuleId | 'base', change: (has: Has) => void) => { const all = featuresOf(m), gone = closedFeatures(has), on = all.filter(f => !gone.includes(f)).length; return <details className="parts"><summary>{t('operator.parts', { on, all: all.length })}</summary><div className="parts-list" role="group" aria-label={`${t('operator.parts.of')}: ${t(`module.${m}`)}`}>
    {all.map(f => { const need = FEATURES[f].needs as FeatureId | undefined; return <label key={f} className="tick"><input type="checkbox" checked={!gone.includes(f)} onChange={e => change({ ...has, off: toggleFeature(has.off, f, e.target.checked) })} /><span>{t(`feature.${f}`)}{need && <small>{t('operator.modules.needs', { name: t(`feature.${need}`) })}</small>}</span></label> })}</div></details> }
  const boxes = (has: Has, change: (has: Has) => void) => <fieldset className="stack modules"><legend>{t('operator.modules')}</legend>
    <div className="field"><label htmlFor="business">{t('operator.business')}</label><select id="business" value="" onChange={e => { const b = BUSINESSES[e.target.value as BusinessId]; if (b) change({ modules: [...b.modules], off: [...b.off] }) }}><option value="">{t('operator.business.choose')}</option>{BUSINESS_IDS.map(b => <option key={b} value={b}>{t(`business.${b}`)}</option>)}</select><small>{t('operator.business.hint')}</small></div>
    <div className="module"><label className="tick"><input type="checkbox" checked disabled readOnly /><span>{t('module.base')}<small>{t('module.base.body')}</small></span></label>{parts(has, 'base', change)}</div>
    {MODULE_IDS.map(m => <div key={m} className="module"><label className="tick"><input type="checkbox" checked={has.modules.includes(m)} onChange={e => change({ ...has, modules: toggleModule(has.modules, m, e.target.checked) })} /><span>{t(`module.${m}`)}<small>{t(`module.${m}.body`)}{MODULES[m].needs.map(n => ` ${t('operator.modules.needs', { name: t(`module.${n}`) })}`)}</small></span></label>
      {has.modules.includes(m) && featuresOf(m).length > 0 && parts(has, m, change)}</div>)}</fieldset>
  const problem = error && <p className="note note-bad" role="alert">{error}</p>
  const address = link && `${window.location.origin}${link.path}`
  return <>
    <div className="app">
      <aside id="side" className={drawer ? 'side open' : 'side'}>
        <div className="side-head"><a href="/operator" aria-label={t('app.name')}><img src="/brand/erpello-mark-color.svg" alt="" /></a><strong>{t('operator.title')}</strong></div>
        <SideMenu areas={AREAS} open={areaId} before={<button type="button" className="area alone" aria-current={area ? undefined : 'true'} onClick={() => { setAreaId(''); setDrawer(false) }}><Building2 size={18} aria-hidden="true" />{t('operator.companies')}</button>}
          link={({ key, className, on, area: id, item, children }) => <button type="button" key={key} className={className} aria-current={on ? 'true' : undefined} aria-expanded={item ? undefined : on} onClick={() => { if (!item) return setAreaId(on ? '' : id!); setError(''); setDrawer(false); setGoing(item) }}>{children}</button>} />
      </aside>
      <div className="work"><header className="bar">
        <button type="button" className="bar-btn menu-btn" aria-expanded={drawer} aria-controls="side" onClick={() => setDrawer(d => !d)}>{drawer ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}{t('nav.menu')}</button>
        <a href="/operator" className="bar-logo" aria-label={t('app.name')}><img src="/brand/erpello-logo-color.svg" alt="" /></a><span className="crumbs"><span className="ltr">{email}</span></span>
        <div className="row nowrap"><LanguageSwitch className="bar-btn" /><button type="button" className="bar-btn" aria-label={t('nav.signOut')} title={t('nav.signOut')} onClick={async () => { await send('/api/operator/logout', 'POST', {}, ''); window.location.assign('/operator/login') }}><LogOut size={18} aria-hidden="true" /></button></div></header>
    <main className="page" onClick={() => setDrawer(false)}>
      <div className="page-head"><div><h1>{t('operator.companies')}</h1><p>{t('operator.intro')}</p></div><button type="button" className="btn btn-main" onClick={() => { setError(''); setAdding(EMPTY) }}>{t('operator.add')}</button></div>
      {!adding && !linking && !turningOff && !choosing && !going && problem}
      {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('operator.company')}</th><th>{t('common.status')}</th><th>{t('operator.modules')}</th><th className="num">{t('operator.people')}</th><th aria-label={t('common.edit')} /></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
        <td><strong><bdi>{r.name}</bdi></strong>{r.canary && <> <span className="pill">{t('operator.canary.short')}</span></>}<div className="muted"><span className="ltr">{r.owner}</span></div><div className="muted">{t('operator.added')}{' '}{r.added}</div></td>
        <td><span className={r.on ? 'pill pill-ok' : 'pill'}>{t(r.on ? 'operator.on' : 'operator.off')}</span><div className="under"><span className={DATABASE_PILL[r.database]} aria-label={`${t('operator.database')}: ${t(`operator.database.${r.database}`)}`}>{t(`operator.database.${r.database}`)}</span></div></td><td>{(r.modules.length ? r.modules : ['base' as const]).map(m => t(`module.${m}`)).join(t('common.comma'))}{partsOff(r) > 0 && <div className="muted">{t('operator.parts.off', { n: partsOff(r) })}</div>}</td><td className="num">{r.people}</td>
        <td><div className="row nowrap end"><button type="button" className="btn btn-small btn-main" disabled={busy} aria-label={`${t('operator.open')}: ${r.name}`} onClick={() => open(r)}>{t('operator.open')}</button><button type="button" className="btn btn-small" disabled={busy} aria-label={`${t('operator.modules')}: ${r.name}`} onClick={() => { setError(''); setChoosing(r) }}>{t('operator.modules')}</button>{r.on && <button type="button" className="btn btn-small" disabled={busy} aria-label={`${t('operator.link')}: ${r.name}`} onClick={() => { setError(''); setLinking(r) }}>{t('operator.link')}</button>}
          {r.on ? <button type="button" className="btn btn-small btn-danger" disabled={busy} aria-label={`${t('operator.turnOff')}: ${r.name}`} onClick={() => { setError(''); setTurningOff(r) }}>{t('operator.turnOff')}</button> : <button type="button" className="btn btn-small" disabled={busy} aria-label={`${t('operator.turnOn')}: ${r.name}`} onClick={() => act('/api/operator/companies', 'PATCH', { id: r.id, status: 'active' })}>{t('operator.turnOn')}</button>}</div></td></tr>)}</tbody></table></div> : <p className="card">{t('operator.empty')}</p>}
      {log.length > 0 && <section className="card"><h2>{t('operator.log')}</h2><ul className="plain-list">{log.map(l => <li key={l.id}><span>{l.what}{l.company && <>{': '}<bdi>{l.company}</bdi></>}</span><span className="muted"><span className="ltr">{l.who}</span>{' · '}{l.when}</span></li>)}</ul></section>}
    </main></div></div>
    {going && <Dialog title={t('operator.which', { page: t(going.label) })} onClose={() => setGoing(null)}><div className="stack">{rows.length ? <ul className="plain-list">{rows.map(r => <li key={r.id}><span><strong><bdi>{r.name}</bdi></strong>{!r.on && <> <span className="pill">{t('operator.off')}</span></>}{!isBought(going, r) && <> <span className="pill">{t('operator.notBought')}</span></>}</span><button type="button" className="btn btn-small btn-main" disabled={busy} aria-label={`${t('operator.open')}: ${r.name}`} onClick={() => open(r, going.href)}>{t('operator.open')}</button></li>)}</ul> : <p>{t('operator.empty')}</p>}{problem}<div className="row"><button type="button" className="btn" onClick={() => setGoing(null)}>{t('common.cancel')}</button></div></div></Dialog>}
    {adding && <Dialog title={t('operator.add')} onClose={() => setAdding(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void act('/api/operator/companies', 'POST', adding) }}>
      {text('name', t('operator.name'), { dir: 'auto', maxLength: 120 })}{text('ownerName', t('operator.ownerName'), { dir: 'auto', maxLength: 120 })}{text('ownerEmail', t('operator.ownerEmail'), { type: 'email', className: 'ltr' })}
      {text('databaseUrl', t('operator.address'), { type: 'password', className: 'ltr', autoComplete: 'off' }, t('operator.address.hint'))}
      {boxes(adding, has => setAdding({ ...adding, ...has }))}
      <label className="tick"><input type="checkbox" checked={adding.canary} onChange={e => setAdding({ ...adding, canary: e.target.checked })} /><span>{t('operator.canary')}<small>{t('operator.canary.hint')}</small></span></label>
      {problem}<div className="row"><button className="btn btn-main" disabled={busy}>{t(busy ? 'operator.adding' : 'operator.add')}</button><button type="button" className="btn" onClick={() => setAdding(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {linking && <Dialog title={t('operator.link')} onClose={() => setLinking(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void act('/api/operator/companies/link', 'POST', { id: linking.id, email: linking.owner }) }}>
      <p>{t('operator.link.body', { name: linking.name })}</p><div className="field"><label htmlFor="link-email">{t('operator.ownerEmail')}</label><input id="link-email" type="email" className="ltr" required value={linking.owner} onChange={e => setLinking({ ...linking, owner: e.target.value })} /></div>
      {problem}<div className="row"><button className="btn btn-main" disabled={busy}>{t('operator.link.make')}</button><button type="button" className="btn" onClick={() => setLinking(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {choosing && <Dialog title={t('operator.modules.of', { name: choosing.name })} onClose={() => setChoosing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void act('/api/operator/companies/modules', 'PATCH', { id: choosing.id, modules: choosing.modules, off: choosing.off }) }}>
      {boxes(choosing, has => setChoosing({ ...choosing, ...has }))}<p className="muted">{t('operator.modules.hint')}</p>
      {problem}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setChoosing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {turningOff && <Confirm title={t('operator.turnOff.title', { name: turningOff.name })} body={t('operator.turnOff.body')} action={t('operator.turnOff')} busy={busy} error={error} onYes={() => act('/api/operator/companies', 'PATCH', { id: turningOff.id, status: 'suspended' })} onClose={() => setTurningOff(null)} />}
    {link && <Dialog title={t('users.link.title', { name: link.name })} onClose={() => setLink(null)}><p>{t(link.kind === 'join' ? 'operator.link.join' : 'operator.link.reset')}</p><p className="key ltr" data-testid="link">{address}</p>
      <div className="row"><CopyButton text={address!} /><button type="button" className="btn btn-main" onClick={() => setLink(null)}>{t('common.close')}</button></div></Dialog>}
    {confirm}
  </>
}
