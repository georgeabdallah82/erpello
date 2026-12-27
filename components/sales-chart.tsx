'use client'
import { useState } from 'react'
import type { SalesDay } from '@/lib/home-sales'
import { formatDay } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { niceTop } from '@/lib/scale'

const COLOURS = { till: 'var(--bar-till)', invoices: 'var(--bar-invoices)' }
// A column for each day. Pointing at one, or moving to it with the keyboard, says its figures; the table has them all.
export function SalesChart({ days, series, currency, total, note }: { days: SalesDay[]; series: ('till' | 'invoices')[]; currency: string; total: string; note: string }) {
  const { t, locale } = useI18n(), [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false)
  const money = (n: number) => formatMoney(n, locale, currency), sum = (d: SalesDay) => series.reduce((n, s) => n + d[s], 0), top = niceTop(Math.max(...days.map(sum))), date = (d: string) => formatDay(new Date(`${d}T00:00:00Z`), locale)
  const short = (d: string) => { const [, m, n] = d.split('-').map(Number); return `${n}/${m}` }, some = days.some(d => sum(d) > 0)
  return <section className="card"><div className="chart-head"><div><h2>{t('home.sales')}</h2>{some && <div className="chart-total">{total}</div>}<p className="muted">{some ? note : t('home.sales.days')}</p></div>
      {some && <div className="row">{series.length > 1 && !table && <div className="legend">{series.map(s => <span key={s}><i style={{ background: COLOURS[s] }} />{t(`home.sales.${s}`)}</span>)}</div>}<button type="button" className="btn btn-small" onClick={() => setTable(x => !x)}>{t(table ? 'home.sales.chart' : 'home.sales.table')}</button></div>}</div>
    {!some ? <div className="chart-empty"><strong>{t('home.sales.empty')}</strong><span>{t('home.sales.empty.body')}</span></div>
      : table ? <div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th>{series.map(s => <th key={s} className="num">{t(`home.sales.${s}`)}</th>)}{series.length > 1 && <th className="num">{t('purchases.total')}</th>}</tr></thead><tbody>{days.filter(d => sum(d) > 0).reverse().map(d => <tr key={d.day}><td>{date(d.day)}</td>{series.map(s => <td key={s} className="num">{money(d[s])}</td>)}{series.length > 1 && <td className="num">{money(sum(d))}</td>}</tr>)}</tbody></table></div>
      : <div className="chart" onMouseLeave={() => setAt(null)}>
        <div className="chart-scale" aria-hidden="true">{[4, 3, 2, 1, 0].map(n => <span key={n} className="ltr">{money(top * n / 4).replace(/\.00(?=\D*$)/, '')}</span>)}</div>
        <div className="chart-days"><div className="chart-lines" aria-hidden="true">{[1, 2, 3, 4].map(n => <i key={n} />)}</div>
          {days.map((d, i) => <button type="button" key={d.day} aria-label={`${date(d.day)}: ${money(sum(d))}`} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)}>{[...series].reverse().map(s => d[s] > 0 && <i key={s} style={{ background: COLOURS[s], blockSize: `${d[s] / top * 100}%` }} />)}</button>)}
          {at !== null && <div className="chart-tip" style={at < days.length / 2 ? { insetInlineStart: `calc(${(at + 1) / days.length * 100}% + 6px)` } : { insetInlineEnd: `calc(${(days.length - at) / days.length * 100}% + 6px)` }}><strong>{date(days[at].day)}</strong>{series.map(s => <span key={s}><i style={{ background: COLOURS[s] }} />{t(`home.sales.${s}`)}<b>{money(days[at][s])}</b></span>)}{series.length > 1 && <span>{t('purchases.total')}<b>{money(sum(days[at]))}</b></span>}</div>}</div>
        <div className="chart-foot" aria-hidden="true">{days.map((d, i) => <span key={d.day}>{(days.length - 1 - i) % 7 === 0 && <span className="ltr">{short(d.day)}</span>}</span>)}</div></div>}
  </section>
}
