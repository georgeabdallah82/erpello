import Link from 'next/link'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, hasMessage } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { historyOf, type About } from '@/lib/history'
import type { Step } from '@/lib/steps'

// The page of one record, the same in every module: what can be done next and how far it is, on top; what it is, with ways to what
// belongs to it; its details; and what happened to it at the side.
export type Shortcut = { label: string; value: React.ReactNode; href?: string } | null | false | undefined
type Props = { title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; steps?: Step[]; shortcuts?: Shortcut[]; about?: About[]; children: React.ReactNode }

export async function RecordPage({ title, sub, actions, steps, shortcuts = [], about, children }: Props) {
  const { t } = await getI18n()
  return <div className={about ? 'record record-wide' : 'record'}><div className="record-main">
      {(actions || steps) && <div className="record-bar"><div className="row">{actions}</div>{steps && <Steps steps={steps} label={t('record.steps')} />}</div>}
      <div className="card record-head"><div><div className="title">{title}</div>{sub && <p>{sub}</p>}</div><Shortcuts items={shortcuts} label={t('record.shortcuts')} /></div>
      {children}</div>
    {about && <History about={about} />}</div>
}
export function Shortcuts({ items, label }: { items: Shortcut[]; label: string }) {
  const shown = items.flatMap(s => s || [])
  return shown.length > 0 && <nav className="shortcuts" aria-label={label}>{shown.map(s => { const inside = <><strong>{s.value}</strong><span>{s.label}</span></>; return s.href ? <Link key={s.label} href={s.href}>{inside}</Link> : <div key={s.label}>{inside}</div> })}</nav>
}
export function Steps({ steps, label }: { steps: Step[]; label: string }) {
  return <ol className="steps" aria-label={label}>{steps.map(s => <li key={s.label} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined}>{s.label}</li>)}</ol>
}
export async function History({ about }: { about: About[] }) {
  const [{ t, locale }, { told, more }, { timeZone }] = await Promise.all([getI18n(), historyOf(about), getCompanyProfile()])
  return <aside className="card record-side"><h2>{t('record.history')}</h2>{told.length ? <ol className="told">{told.map(h => { const key = `action.${h.action}`; return <li key={h.id}><div>{hasMessage(key) ? t(key) : h.action}{h.number && <> {h.href ? <Link className="ltr" href={h.href}>{h.number}</Link> : <span className="ltr">{h.number}</span>}</>}{h.times > 1 && <span className="muted ltr"> {`×${h.times}`}</span>}</div>
      {h.reason && <div><bdi>{h.reason}</bdi></div>}<div className="muted"><bdi>{h.who ?? t('common.system')}</bdi> · {formatDateTime(h.at, locale, timeZone)}</div></li> })}</ol> : <p className="muted">{t('record.history.none')}</p>}{more && <p className="muted">{t('record.history.more')}</p>}</aside>
}
// How much of a line is done. The number is beside it.
export const Progress = ({ of, done }: { of: number; done: number }) => <svg className="progress" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="4" rx="2" /><rect width={of ? Math.min(100, (done / of) * 100) : 0} height="4" rx="2" /></svg>
