import type { Slip } from '@/lib/till-server'

// A receipt for an 80 mm printer: one narrow column, in black.
export function Receipt({ slip }: { slip: Slip }) {
  const rows = (list: [string, string][]) => <dl>{list.map(([label, value]) => <div key={label + value}><dt><bdi>{label}</bdi></dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
  return <article className="receipt" lang={slip.locale} dir={slip.locale === 'ar' ? 'rtl' : 'ltr'}>
    <header>{slip.logo && <img src={`/api/files/${slip.logo}`} alt="" />}<strong><bdi>{slip.name}</bdi></strong>{slip.under.map(x => <span key={x}><bdi>{x}</bdi></span>)}<strong className="receipt-title">{slip.title} <span className="ltr">{slip.number}</span></strong></header>
    {rows(slip.facts)}<ul>{slip.lines.map((l, i) => <li key={i}><bdi>{l.name}</bdi><div><span><bdi>{l.detail}</bdi></span><span><bdi>{l.total}</bdi></span></div></li>)}</ul>{rows(slip.totals)}{rows(slip.paid)}
    {slip.note && <p><bdi>{slip.note}</bdi></p>}</article>
}
