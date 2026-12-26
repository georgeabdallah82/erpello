'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { EXTRA_PERMISSIONS, PERMISSION_AREAS, areaPermissions } from '@/lib/permission-groups'
import { withinModules, type ModuleId } from '@/lib/modules'
import { ALL_PERMISSIONS, type Permission } from '@/lib/permissions'

type Person = { id: string; name: string; email: string; phone: string; role: string; state: 'active' | 'invited' | 'off'; lastLogin: string | null }
type Role = { id: string; name: string; description: string; permissions: Permission[] }
const BUILT_IN = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SUPPORT', 'EDITOR'] as const
const PILL = { active: 'pill pill-ok', invited: 'pill pill-wait', off: 'pill pill-bad' }

export function UsersAdmin({ people, roles, me, modules, canManage }: { modules: ModuleId[]; people: Person[]; roles: Role[]; me: string; canManage: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [tab, setTab] = useState<'people' | 'roles'>('people'), [error, setError] = useState('')
  const [person, setPerson] = useState<Person | 'new' | null>(null), [role, setRole] = useState<Role | 'new' | null>(null)
  const [link, setLink] = useState<{ kind: 'join' | 'reset'; name: string; path: string } | null>(null)
  const roleName = (value: string) => value.startsWith('custom:') ? roles.find(r => `custom:${r.id}` === value)?.name ?? '' : t(`role.${value as 'ADMIN'}`)
  async function act(url: string, method: string, body: unknown) {
    setError('')
    const res = await run(url, method, body)
    if (res.ok) { router.refresh(); if (res.data.path) setLink(res.data); return true }
    if (res.error) setError(res.error)
    return false
  }
  const problem = error && <p className="note note-bad" role="alert">{error}</p>
  const close = () => { setPerson(null); setRole(null); setError('') }
  return <>
    <div className="tabs" role="tablist" aria-label={t('users.title')}>{(['people', 'roles'] as const).map(k => <button key={k} type="button" role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="panel" onClick={() => setTab(k)}>{t(`users.tab.${k}`)}</button>)}</div>
    <div id="panel" className="stack" role="tabpanel" aria-labelledby={`tab-${tab}`}>
      {tab === 'people' ? <>
        {canManage && <div className="row"><button type="button" className="btn btn-main" onClick={() => setPerson('new')}>{t('users.add')}</button></div>}
        <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('common.role')}</th><th>{t('common.status')}</th><th>{t('users.lastLogin')}</th>{canManage && <th />}</tr></thead>
          <tbody>{people.map(p => <tr key={p.id}><td><strong>{p.name}</strong>{p.id === me && <> <span className="pill">{t('users.you')}</span></>}<br /><span className="muted ltr">{p.email}</span></td><td>{roleName(p.role)}</td><td><span className={PILL[p.state]}>{t(`users.status.${p.state}`)}</span></td><td>{p.lastLogin ?? t('common.never')}</td>
            {canManage && <td className="actions"><button type="button" className="btn btn-small" aria-label={t('users.actions', { name: p.name })} onClick={() => setPerson(p)}>{t('common.edit')}</button></td>}</tr>)}</tbody></table></div>
      </> : <>
        {canManage && <div className="row"><button type="button" className="btn btn-main" onClick={() => setRole('new')}>{t('roles.add')}</button></div>}
        <p className="note">{t('roles.ownerNote')}</p>
        <section className="card"><h2>{t('roles.custom')}</h2>{roles.length ? <ul className="todo">{roles.map(r => <li key={r.id}><div><h3>{r.name}</h3><p className="muted">{r.description}</p></div>{canManage && <button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => setRole(r)}>{t('common.edit')}</button>}</li>)}</ul> : <p className="muted">{t('roles.empty')}</p>}</section>
        <section className="card"><h2>{t('roles.builtIn')}</h2><ul className="todo">{BUILT_IN.map(r => <li key={r}><div><h3>{t(`role.${r}`)}</h3><p className="muted">{t(`role.${r}.body`)}</p></div></li>)}</ul></section>
      </>}
    </div>
    {person && <PersonDialog key={person === 'new' ? 'new' : person.id} person={person === 'new' ? null : person} me={me} roles={roles} busy={busy} problem={problem} onClose={close} act={async (u, m, b) => { if (await act(u, m, b)) close() }} />}
    {role && <RoleDialog modules={modules} role={role === 'new' ? null : role} busy={busy} problem={problem} onClose={close} act={async (m, b) => { if (await act('/api/admin/roles', m, b)) close() }} />}
    {link && <Dialog title={t('users.link.title', { name: link.name })} onClose={() => setLink(null)}>
      <p>{t(link.kind === 'join' ? 'users.link.join' : 'users.link.reset')}</p><p className="key ltr" data-testid="link">{`${window.location.origin}${link.path}`}</p>
      <div className="row"><CopyButton text={`${window.location.origin}${link.path}`} /><button type="button" className="btn btn-main" onClick={() => setLink(null)}>{t('common.close')}</button></div></Dialog>}
    {confirm}
  </>
}

function PersonDialog({ person, me, roles, busy, problem, onClose, act }: { person: Person | null; me: string; roles: Role[]; busy: boolean; problem: React.ReactNode; onClose: () => void; act: (url: string, method: string, body: unknown) => void }) {
  const { t } = useI18n()
  const [form, setForm] = useState({ name: person?.name ?? '', email: person?.email ?? '', phone: person?.phone ?? '', role: person?.role ?? 'SUPPORT' }), [sure, setSure] = useState(false)
  const link = (kind: 'join' | 'reset', twoStep = false) => act('/api/admin/users/link', 'POST', { id: person!.id, kind, twoStep })
  return <Dialog title={person?.name ?? t('users.add')} onClose={onClose}>
    <form className="stack" onSubmit={e => { e.preventDefault(); if (person) { const { email: _, role, ...rest } = form; act('/api/admin/users', 'PATCH', { id: person.id, ...rest, ...(person.id === me ? {} : { role }) }) } else act('/api/admin/users', 'POST', form) }}>
      <div className="field"><label htmlFor="p-name">{t('common.name')}</label><input id="p-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required maxLength={120} /></div>
      <div className="field"><label htmlFor="p-email">{t('common.email')}</label><input id="p-email" className="ltr" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required disabled={!!person} /></div>
      <div className="field"><label htmlFor="p-phone">{t('common.phone')} <span className="muted">({t('common.optional')})</span></label><input id="p-phone" className="ltr" type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} maxLength={40} /></div>
      <div className="field"><label htmlFor="p-role">{t('common.role')}</label><select id="p-role" value={form.role} disabled={person?.id === me} onChange={e => setForm({ ...form, role: e.target.value })}>
        <optgroup label={t('roles.builtIn')}>{BUILT_IN.map(r => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</optgroup>
        {roles.length > 0 && <optgroup label={t('roles.custom')}>{roles.map(r => <option key={r.id} value={`custom:${r.id}`}>{r.name}</option>)}</optgroup>}</select></div>
      {!person && <p className="note">{t('users.add.note')}</p>}{problem}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t(person ? 'common.save' : 'users.add.submit')}</button><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button></div>
    </form>
    {person && person.id !== me && <div className="row">
      {person.state === 'invited' && <button type="button" className="btn btn-small" disabled={busy} onClick={() => link('join')}>{t('users.newLink')}</button>}
      {person.state === 'active' && <><button type="button" className="btn btn-small" disabled={busy} onClick={() => link('reset')}>{t('users.reset')}</button><button type="button" className="btn btn-small" disabled={busy} onClick={() => link('reset', true)}>{t('users.resetAll')}</button></>}
      {person.state === 'off' ? <button type="button" className="btn btn-small" disabled={busy} onClick={() => act('/api/admin/users', 'PATCH', { id: person.id, isActive: true })}>{t('users.turnOn')}</button> : !sure && <button type="button" className="btn btn-small btn-danger" onClick={() => setSure(true)}>{t('users.turnOff')}</button>}
      {sure && <div className="note note-bad stack"><p>{t('users.turnOff.confirm', { name: person.name })}</p><div className="row"><button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => act('/api/admin/users', 'PATCH', { id: person.id, isActive: false })}>{t('users.turnOff')}</button><button type="button" className="btn btn-small" onClick={() => setSure(false)}>{t('common.cancel')}</button></div></div>}
    </div>}
  </Dialog>
}

function RoleDialog({ modules, role, busy, problem, onClose, act }: { modules: ModuleId[]; role: Role | null; busy: boolean; problem: React.ReactNode; onClose: () => void; act: (method: string, body: unknown) => void }) {
  const { t } = useI18n(), bought = withinModules(ALL_PERMISSIONS, modules)
  const [name, setName] = useState(role?.name ?? ''), [description, setDescription] = useState(role?.description ?? ''), [has, setHas] = useState(new Set<Permission>(role?.permissions)), [sure, setSure] = useState(false)
  const toggle = (p: Permission, on: boolean, also?: Permission | null) => setHas(old => { const next = new Set(old); if (on) { next.add(p); if (also) next.add(also) } else { next.delete(p); if (also) next.delete(also) } return next })
  const box = (p: Permission | null, label: string, onChange: (on: boolean) => void) => <td className="check-cell">{p && <input type="checkbox" aria-label={label} checked={has.has(p)} onChange={e => onChange(e.target.checked)} />}</td>
  return <Dialog title={role?.name ?? t('roles.add')} onClose={onClose}>
    <form className="stack" onSubmit={e => { e.preventDefault(); act(role ? 'PATCH' : 'POST', { id: role?.id, name, description, permissions: [...has] }) }}>
      <div className="field"><label htmlFor="r-name">{t('common.name')}</label><input id="r-name" value={name} onChange={e => setName(e.target.value)} required maxLength={60} /></div>
      <div className="field"><label htmlFor="r-about">{t('roles.description')} <span className="muted">({t('common.optional')})</span></label><input id="r-about" value={description} onChange={e => setDescription(e.target.value)} maxLength={200} /></div>
      <h3>{t('roles.permissions')}</h3>
      <div className="table-wrap"><table><thead><tr><th>{t('roles.area')}</th><th>{t('roles.view')}</th><th>{t('roles.manage')}</th></tr></thead><tbody>
        {/* Changing something needs seeing it, and not seeing it means not changing it. */}
        {/* What the company hasn't bought isn't offered. What a role had of it stays saved, for when it is. */}
        {PERMISSION_AREAS.map(a => { const { view, manage } = areaPermissions(a, bought), label = t(`perm.${a}`); return view || manage ? <tr key={a}><td>{label}</td>{box(view, `${label}: ${t('roles.view')}`, on => toggle(view!, on, on ? null : manage))}{box(manage, `${label}: ${t('roles.manage')}`, on => toggle(manage!, on, on ? view : null))}</tr> : null })}
        {EXTRA_PERMISSIONS.map(p => { const label = t(`perm.${p}`); return <tr key={p}><td>{label}</td><td />{box(p, label, on => toggle(p, on))}</tr> })}
      </tbody></table></div>
      {problem}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>{role && !sure && <button type="button" className="btn btn-danger" onClick={() => setSure(true)}>{t('common.delete')}</button>}</div>
      {sure && role && <div className="note note-bad stack"><p>{t('roles.delete.confirm', { name: role.name })}</p><div className="row"><button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => act('DELETE', { id: role.id })}>{t('common.delete')}</button><button type="button" className="btn btn-small" onClick={() => setSure(false)}>{t('common.cancel')}</button></div></div>}
    </form>
  </Dialog>
}
