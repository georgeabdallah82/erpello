import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { ReportPage, linker } from '@/components/report'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { reportContext } from '@/lib/reports'
import { priceReport, readPriceFilter } from '@/lib/reports/prices'

export async function generateMetadata() { return { title: (await getI18n()).t('page.reportPrices') } }
export default async function PriceReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await pageUser('reports.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, { context } = await reportContext(user), f = readPriceFilter(query), report = await priceReport(f, context, { page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = linker('/admin/reports/prices', f)
  return <ReportPage title={t('page.reportPrices')} intro={t('reports.prices.intro')} report={report} file={linker('/api/admin/reports/prices', f)({})} link={link} empty={t(f.view === 'changes' && !f.q ? 'reports.prices.changes.empty' : 'products.noMatch')} tabs={(['now', 'changes'] as const).map(view => ({ label: t(`reports.prices.${view}`), href: link({ view }), on: view === f.view }))}>
    <Filters action="/admin/reports/prices"><input type="hidden" name="view" value={f.view} /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={f.q} placeholder={t('stock.find.hint')} /></div><button className="btn">{t('common.search')}</button></Filters></ReportPage>
}
