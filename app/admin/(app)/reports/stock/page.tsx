import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { Days, Periods, ReportPage, linker } from '@/components/report'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { maySee, reportContext } from '@/lib/reports'
import { SOON, readStockFilter, stockReport } from '@/lib/reports/stock'

export async function generateMetadata() { return { title: (await getI18n()).t('reports.stock.title') } }
export default async function StockReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await pageUser('reports.view')
  if (!user || !maySee(user, 'stock')) return <Denied />
  const { t } = await getI18n(), query = await searchParams, { context, today } = await reportContext(user), f = readStockFilter(query, today), report = await stockReport(f, context, { page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = linker('/admin/reports/stock', f)
  return <ReportPage title={t('reports.stock.title')} intro={t('reports.stock.intro')} report={report} file={linker('/api/admin/reports/stock', f)({})} link={link} empty={t('products.noMatch')} tabs={(['product', 'category'] as const).map(by => ({ label: t(by === 'product' ? 'reports.stock.byItem' : 'reports.stock.byCategory'), href: link({ by, show: '' }), on: f.by === by }))}>
    <Periods range={f} today={today} link={link} t={t} />
    <Filters action="/admin/reports/stock"><input type="hidden" name="by" value={f.by} /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={f.q} placeholder={t('stock.find.hint')} /></div><Days range={f} t={t} />
      {f.by === 'product' && <div className="field"><label htmlFor="show">{t('reports.show')}</label><select id="show" name="show" defaultValue={f.show}><option value="">{t('common.all')}</option><option value="still">{t('reports.stock.still')}</option><option value="soon">{t('reports.stock.soon', { n: SOON })}</option></select></div>}<button className="btn">{t('people.show')}</button></Filters></ReportPage>
}
