import { Denied } from '@/components/denied'
import { companyToday } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { findCustomers, lastRate } from '@/lib/receivables-server'
import { sellers } from '@/lib/salespeople-server'
import { InvoiceForm } from '../invoice-form'

export async function generateMetadata() { return { title: (await getI18n()).t('invoices.add') } }
export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  const user = await pageUser('receivables.manage')
  if (!user) return <Denied />
  const { t } = await getI18n(), { customer } = await searchParams, [found, locations, today, rate, company, people] = await Promise.all([customer ? findCustomers('', String(customer)) : [], openLocations(), companyToday(), lastRate(), getCompanyProfile(), sellers()])
  return <><div className="page-head"><div><h1>{t('invoices.add')}</h1><p>{t('invoices.new.intro')}</p></div></div><InvoiceForm people={people} start={found[0] ?? null} company={{ vatBps: company.vatBps, pricesWithVat: company.pricesWithVat }} locations={locations.map(l => ({ id: l.id, name: l.name }))} today={today} rate={rate} /></>
}
