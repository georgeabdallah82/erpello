import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { Days, Periods, ReportPage } from '@/components/report'
import { rangeBefore } from '@/lib/date-range'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { changeOf, marginOf } from '@/lib/report'
import { reportContext } from '@/lib/reports'
import { WAYS, WAY_GROUPS, keptNames, productFields, readSalesFilter, salesFigures, salesLink, salesReport } from '@/lib/reports/sales'

type Query = Record<string, string | string[] | undefined>
export async function generateMetadata() { return { title: (await getI18n()).t('page.reportSales') } }
export default async function SalesReportPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('reports.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, { context, today } = await reportContext(user), f = readSalesFilter(query, today), before = f.compare ? rangeBefore(f, f.compare) : null
  const [report, kept, fields, then] = await Promise.all([salesReport(f, context, { page: Math.trunc(Number(query.page)) || 1, size: 50 }), keptNames(f, t), productFields(), before ? salesFigures({ ...f, ...before, by: 'day', compare: '' }, context.zone, { page: 1, size: 1 }) : null])
  const money = (n: number) => formatMoney(n, locale), day = (d: string) => formatDay(new Date(`${d}T00:00:00Z`), locale), { totals, profit } = report, link = (change: Record<string, string>) => `${salesLink({ ...f, ...change })}${change.page ? `&page=${change.page}` : ''}`
  const versus = (now: number, was: number) => { const c = changeOf(now, was); return then && <small className={now < was ? 'bad' : 'muted'}>{c === null ? t('reports.was', { amount: money(was) }) : t(c < 0 ? 'reports.less' : 'reports.more', { percent: Math.abs(c) })}</small> }
  return <ReportPage title={t('page.reportSales')} intro={t('reports.sales.intro')} report={report} file={salesLink(f, {}, '/api/admin/reports/sales')} link={link} empty={t('reports.sales.empty')}
    kept={kept.map(k => ({ label: k.label, name: k.name, off: salesLink(f, { keep: { ...f.keep, [k.way]: undefined } }) }))}
    stats={[{ label: t('reports.net'), value: money(totals.net), note: versus(totals.net, then?.totals.net ?? 0) }, ...(profit ? [{ label: t('reports.profit'), value: money(totals.net - totals.cost), note: <>{versus(totals.net - totals.cost, then ? then.totals.net - then.totals.cost : 0)}{!then && <small className="muted">{t('reports.marginIs', { percent: marginOf(totals.net, totals.cost) ?? 0 })}</small>}</> }] : []), { label: t('reports.sales.count'), value: totals.sales.toLocaleString('en-US'), note: totals.sales > 0 && <small className="muted">{t('reports.average', { amount: money(Math.round(totals.sold / totals.sales)) })}</small> }, { label: t('reports.back'), value: money(totals.back) }]}>
    <Periods range={f} today={today} link={link} t={t} />
    <Filters action="/admin/reports/sales"><Days range={f} t={t} />
      <div className="field"><label htmlFor="by">{t('reports.by')}</label><select id="by" name="by" defaultValue={f.by === 'field' ? `field:${f.field}` : f.by}>{WAY_GROUPS.map(g => <optgroup key={g.label} label={t(g.label)}>{g.ways.map(w => <option key={w} value={w}>{t(WAYS[w].label)}</option>)}{g.label === 'reports.group.what' && fields.map(x => <option key={x.id} value={`field:${x.id}`}>{x.name}</option>)}</optgroup>)}</select></div>
      <div className="field"><label htmlFor="compare">{t('reports.compare')}</label><select id="compare" name="compare" defaultValue={f.compare}><option value="">{t('reports.compare.no')}</option><option value="before">{t('reports.compare.before')}</option><option value="year">{t('reports.compare.year')}</option></select></div>
      {Object.entries(f.keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}<button className="btn">{t('people.show')}</button></Filters>
    {before && <p className="said muted">{t('reports.comparing', { from: day(before.from), to: day(before.to) })}</p>}
  </ReportPage>
}
