import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { Days, Periods, ReportPage, linker } from '@/components/report'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { reportContext } from '@/lib/reports'
import { peopleReport, readPeopleFilter } from '@/lib/reports/people'

export async function generateMetadata() { return { title: (await getI18n()).t('reports.people.title') } }
export default async function CustomersReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await pageUser('reports.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, { context, today } = await reportContext(user), f = readPeopleFilter(query, today), report = await peopleReport(f, context, { page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = linker('/admin/reports/customers', f)
  return <ReportPage title={t('reports.people.title')} intro={t('reports.people.intro')} report={report} file={linker('/api/admin/reports/customers', f)({})} link={link} empty={t('customers.none')}>
    <Periods range={f} today={today} link={link} t={t} />
    <Filters action="/admin/reports/customers"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={f.q} placeholder={t('invoices.customer.hint')} /></div><Days range={f} t={t} />
      <div className="field"><label htmlFor="show">{t('reports.show')}</label><select id="show" name="show" defaultValue={f.show}><option value="">{t('common.all')}</option><option value="bought">{t('reports.people.bought')}</option><option value="quiet">{t('reports.people.quiet')}</option>{hasPermission(user, 'receivables.view') && <option value="owes">{t('reports.people.owing')}</option>}</select></div><button className="btn">{t('people.show')}</button></Filters></ReportPage>
}
