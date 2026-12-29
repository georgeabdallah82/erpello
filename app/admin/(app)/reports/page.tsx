import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import type { MessageKey } from '@/lib/i18n'
import { pageUser } from '@/lib/page'
import { maySee, type ReportId } from '@/lib/reports'

// Every report by its name, so nobody has to know which page it is on.
const S = '/admin/reports/sales?by=', GROUPS: { label: MessageKey; links: { report: ReportId; label: MessageKey; href: string }[] }[] = [
  { label: 'page.reportSales', links: [
    { report: 'sales', label: 'reports.list.day', href: `${S}day` }, { report: 'sales', label: 'reports.list.month', href: `${S}month` }, { report: 'sales', label: 'reports.list.document', href: `${S}document` }, { report: 'sales', label: 'reports.list.customer', href: `${S}customer` }, { report: 'sales', label: 'reports.list.product', href: `${S}product` }, { report: 'sales', label: 'reports.list.category', href: `${S}category` },
    { report: 'sales', label: 'reports.list.brand', href: `${S}brand` }, { report: 'sales', label: 'reports.list.branch', href: `${S}branch` }, { report: 'sales', label: 'reports.list.town', href: `${S}town` }, { report: 'sales', label: 'reports.list.seller', href: `${S}seller` }, { report: 'sales', label: 'reports.list.list', href: `${S}list` }, { report: 'sales', label: 'reports.list.change', href: `${S}product&compare=before` }] },
  { label: 'page.customers', links: [{ report: 'customers', label: 'reports.list.people', href: '/admin/reports/customers' }, { report: 'customers', label: 'reports.list.quiet', href: '/admin/reports/customers?show=quiet' }, { report: 'owed', label: 'reports.list.owedMonth', href: '/admin/reports/owed' }, { report: 'owed', label: 'reports.list.owedInvoice', href: '/admin/reports/owed?view=invoice' }, { report: 'owed', label: 'reports.list.loose', href: '/admin/reports/owed?view=loose' }] },
  { label: 'area.stock', links: [{ report: 'stock', label: 'reports.list.items', href: '/admin/reports/stock' }, { report: 'stock', label: 'reports.list.stockCategory', href: '/admin/reports/stock?by=category' }, { report: 'stock', label: 'reports.list.still', href: '/admin/reports/stock?show=still' }, { report: 'stock', label: 'reports.list.soon', href: '/admin/reports/stock?show=soon' }] },
  { label: 'page.reportPrices', links: [{ report: 'prices', label: 'reports.list.prices', href: '/admin/reports/prices' }, { report: 'prices', label: 'reports.list.priceChanges', href: '/admin/reports/prices?view=changes' }] },
]
export async function generateMetadata() { return { title: (await getI18n()).t('page.reports') } }
export default async function ReportsPage() {
  const user = await pageUser('reports.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), groups = GROUPS.map(g => ({ ...g, links: g.links.filter(l => maySee(user, l.report)) })).filter(g => g.links.length)
  return <><div className="page-head"><div><h1>{t('page.reports')}</h1><p>{t('reports.intro')}</p></div></div>
    <div className="report-list">{groups.map(g => <section key={g.label} className="card"><h2>{t(g.label)}</h2><ul>{g.links.map(l => <li key={l.label}><Link href={l.href}>{t(l.label)}</Link></li>)}</ul></section>)}</div></>
}
