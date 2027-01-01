import { Denied } from '@/components/denied'
import { companyToday } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { feesOn, taxes } from '@/lib/lists-server'
import { pageUser } from '@/lib/page'
import { db } from '@/lib/prisma'
import { findCustomers, lastRate } from '@/lib/receivables-server'
import { sellers } from '@/lib/salespeople-server'
import { InvoiceForm } from '../invoice-form'
import { sees } from '@/lib/auth'

type Query = { customer?: string; kind?: string; invoice?: string }
export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }) { return { title: (await getI18n()).t((await searchParams).kind === 'debit' ? 'debits.add' : 'invoices.add') } }
export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('receivables.manage')
  if (!user) return <Denied />
  const { t } = await getI18n(), { customer, kind, invoice } = await searchParams
  if (kind === 'debit' && !sees(user, 'debitNotes')) return <Denied />
  const about = kind === 'debit' && invoice ? await db.customerInvoice.findFirst({ where: { id: String(invoice), voidedAt: null }, select: { id: true, number: true, userId: true } }) : null, whose = about?.userId ?? customer, [found, locations, today, rate, company, people, taxList, fees] = await Promise.all([whose ? findCustomers('', String(whose)) : [], openLocations(), companyToday(), lastRate(), getCompanyProfile(), sellers(), taxes(), feesOn()])
  return <><div className="page-head"><div><h1>{t(kind === 'debit' ? 'debits.add' : 'invoices.add')}</h1><p>{t(kind === 'debit' ? 'debits.intro' : 'invoices.new.intro')}</p></div></div><InvoiceForm debit={kind === 'debit' ? about ?? true : undefined} people={people} start={found[0] ?? null} company={{ pricesWithVat: company.pricesWithVat, taxes: taxList, fees }} locations={locations.map(l => ({ id: l.id, name: l.name }))} today={today} rate={rate} /></>
}
