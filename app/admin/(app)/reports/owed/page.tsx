import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { ReportPage, linker } from '@/components/report'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { maySee, reportContext } from '@/lib/reports'
import { OWED_VIEWS, owedReport, readOwedFilter } from '@/lib/reports/owed'

export async function generateMetadata() { return { title: (await getI18n()).t('page.receivables') } }
export default async function OwedReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await pageUser('reports.view')
  if (!user || !maySee(user, 'owed')) return <Denied />
  const { t } = await getI18n(), query = await searchParams, { context, today } = await reportContext(user), f = readOwedFilter(query), report = await owedReport(f, today, context, { page: Math.trunc(Number(query.page)) || 1, size: 50 }), asked = { view: f.view, q: f.q, late: f.late ? '1' : '' }, link = linker('/admin/reports/owed', asked)
  return <ReportPage title={t('page.receivables')} intro={t('reports.owed.intro')} report={report} file={linker('/api/admin/reports/owed', asked)({})} link={link} empty={t(f.q || f.late ? 'reports.empty' : f.view === 'loose' ? 'reports.owed.loose.empty' : 'reports.owed.empty')} tabs={OWED_VIEWS.map(v => ({ label: t(`reports.owed.${v}`), href: `/admin/reports/owed?view=${v}`, on: v === f.view }))}>
    <Filters action="/admin/reports/owed"><input type="hidden" name="view" value={f.view} /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={f.q} placeholder={t('invoices.customer.hint')} /></div>{f.view === 'invoice' && <label className="tick"><input type="checkbox" name="late" value="1" defaultChecked={f.late} /><span>{t('reports.owed.lateOnly')}</span></label>}<button className="btn">{t('common.search')}</button></Filters></ReportPage>
}
