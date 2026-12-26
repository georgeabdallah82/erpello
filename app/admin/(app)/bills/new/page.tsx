import Link from 'next/link'
import { Denied } from '@/components/denied'
import { companyToday } from '@/lib/batches'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { openSuppliers } from '@/lib/suppliers'
import { BillForm } from '../bill-form'

export async function generateMetadata() { return { title: (await getI18n()).t('bills.add') } }
export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const user = await pageUser('payables.manage')
  if (!user) return <Denied />
  const { t } = await getI18n(), [suppliers, today, query] = await Promise.all([openSuppliers(), companyToday(), searchParams])
  return <><div className="page-head"><div><h1>{t('bills.add')}</h1><p>{t('bills.new.intro')}</p></div></div>
    {suppliers.length ? <BillForm suppliers={suppliers} supplierId={suppliers.find(s => s.id === query.supplier)?.id ?? ''} today={today} /> : <p className="card">{t('purchases.needSupplier')} {hasPermission(user, 'purchaseOrders.manage') && <Link href="/admin/suppliers">{t('suppliers.add')}</Link>}</p>}</>
}
