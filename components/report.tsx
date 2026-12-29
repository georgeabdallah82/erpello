import Link from 'next/link'
import { DownloadButton } from '@/components/download-button'
import { PERIODS, periodOf, type Range } from '@/lib/date-range'
import { formatDay, type Locale } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { per, qty, scaleOf, sumText } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Cell, Column, Report, Say } from '@/lib/report'

// A report on the page, the same for every one: its title and file, its ways of looking, its figures on top, what it is kept to, and
// the table with its total. What the rows are is made in lib/reports.
const NUMBERS: Column['kind'][] = ['money', 'count', 'qty', 'percent']
function shown(c: Cell, kind: Column['kind'], t: Say, locale: Locale, total = false): React.ReactNode {
  if (c.sums) return sumText(t, c.sums)
  if (c.v === null || c.v === undefined || c.v === '') return NUMBERS.includes(kind) ? <span className="muted">{'–'}</span> : null
  if (kind === 'money' && !total && Number(c.v) === 0) return <span className="muted">{'–'}</span>
  if (kind === 'money') return <span className="ltr">{formatMoney(Number(c.v), locale)}</span>
  if (kind === 'day') return <span className="day">{formatDay(new Date(`${c.v}T00:00:00Z`), locale)}</span>
  if (kind === 'percent') return <span className="ltr">{`${c.v}%`}</span>
  if (kind === 'qty') return scaleOf(c.measure) === 1 ? Number(c.v).toLocaleString('en-US') : qty(t, Number(c.v), c.measure)
  return kind === 'count' ? Number(c.v).toLocaleString('en-US') : kind === 'code' ? <span className="ltr">{c.v}</span> : <bdi>{c.v}</bdi>
}
export function ReportTable({ r, t, locale, empty }: { r: Report; t: Say; locale: Locale; empty: string }) {
  if (!r.rows.length) return <p className="card">{empty}</p>
  const side = (k: Column) => (NUMBERS.includes(k.kind) ? 'num' : undefined)
  const inside = (c: Cell, k: Column) => { const text = shown(c, k.kind, t, locale); return <>{c.href && text ? <Link href={c.href}>{text}</Link> : text}{c.sub && <div className="muted">{c.sub}</div>}{k.kind === 'money' && c.measure && scaleOf(c.measure) !== 1 && <div className="muted">{per(t, c.measure)}</div>}{c.bar !== undefined && <div className="meter" aria-hidden="true"><i style={{ inlineSize: `${c.bar * 100}%` }} /></div>}</> }
  return <div className="table-wrap report"><table><thead><tr>{r.columns.map((k, i) => <th key={i} scope="col" className={side(k)}>{k.label}</th>)}</tr></thead>
    <tbody>{r.rows.map((row, n) => <tr key={n}>{r.columns.map((k, i) => <td key={i} className={[side(k), row[i]?.bad && row[i]?.v !== null ? 'bad' : ''].filter(Boolean).join(' ') || undefined}>{inside(row[i] ?? {}, k)}</td>)}</tr>)}</tbody>
    {r.total && <tfoot><tr>{r.columns.map((k, i) => (i === 0 ? <th key={i} scope="row">{r.total![0].v}</th> : <td key={i} className={side(k)}>{Object.keys(r.total![i] ?? {}).length > 0 && shown(r.total![i], k.kind, t, locale, true)}</td>))}</tr></tfoot>}</table></div>
}
type Props = { title: string; intro: string; report: Report; file: string; link: (change: Record<string, string>) => string; tabs?: { label: string; href: string; on: boolean }[]; stats?: { label: string; value: string; note?: React.ReactNode }[]; kept?: { label: string; name: string; off: string }[]; children?: React.ReactNode; empty?: string }
export async function ReportPage({ title, intro, report, file, link, tabs, stats, kept = [], children, empty }: Props) {
  const { t, locale } = await getI18n(), { page, pages } = report
  return <><div className="page-head"><div><h1>{title}</h1><p>{intro}</p></div>{report.count > 0 && <DownloadButton url={file} label={t('value.export')} />}</div>
    {tabs && <nav className="tabs" aria-label={title}>{tabs.map(x => <Link key={x.href} href={x.href} aria-current={x.on ? 'true' : undefined}>{x.label}</Link>)}</nav>}
    {stats && report.count > 0 && <dl className="stats">{stats.map(s => <div className="card" key={s.label}><dt>{s.label}</dt><dd><strong>{s.value}</strong>{s.note}</dd></div>)}</dl>}
    <section className="list">{children}
      {kept.length > 0 && <ul className="chips said" aria-label={t('reports.kept')}>{kept.map(k => <li key={k.label}><span>{k.label}{': '}<strong><bdi>{k.name}</bdi></strong></span><Link href={k.off} aria-label={t('reports.keepOff', { name: k.name })}>{'×'}</Link></li>)}</ul>}
      {report.warn && <p className="note said">{report.warn}</p>}
      <ReportTable r={report} t={t} locale={locale} empty={empty ?? t('reports.empty')} />
      {report.count > 0 && report.notes.map(n => <p key={n} className="said muted">{n}</p>)}
      {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section></>
}
// The days it is about: typed, or the usual ones at a press.
export function Days({ range, t }: { range: Range; t: Say }) {
  return <><div className="field"><label htmlFor="from">{t('coupons.from')}</label><input id="from" name="from" type="date" defaultValue={range.from} /></div><div className="field"><label htmlFor="to">{t('coupons.to')}</label><input id="to" name="to" type="date" defaultValue={range.to} /></div></>
}
export function Periods({ range, today, link, t }: { range: Range; today: string; link: (change: Record<string, string>) => string; t: Say }) {
  return <nav className="periods" aria-label={t('reports.periods')}>{PERIODS.map(p => { const r = periodOf(p, today); return <Link key={p} href={link(r)} aria-current={r.from === range.from && r.to === range.to ? 'true' : undefined}>{t(`reports.period.${p}`)}</Link> })}</nav>
}
// The address of the same page with something changed. What is empty is left out, and a change starts at the first page again.
export const linker = (path: string, query: Record<string, string>) => (change: Record<string, string>) => `${path}?${new URLSearchParams(Object.entries({ ...query, ...change }).filter(([, v]) => v))}`
