import Link from 'next/link'
import { Denied } from '@/components/denied'
import { companyToday } from '@/lib/batches'
import { deliveryChoices } from '@/lib/landed-server'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { openSuppliers } from '@/lib/suppliers'
import { BillForm } from '../bill-form'

export async function generateMetadata() { return { title: (await getI18n()).t('bills.add') } }
export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ supplier?: string; delivery?: string }> }) {
  const user = await pageUser('payables.manage')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, [suppliers, today, deliveries] = await Promise.all([openSuppliers(), companyToday(), deliveryChoices(String(query.delivery ?? ''))]), delivery = deliveries.find(d => d.id === query.delivery)?.id ?? ''
  return <><div className="page-head"><div><h1>{t(delivery ? 'landed.add' : 'bills.add')}</h1><p>{t(delivery ? 'landed.add.intro' : 'bills.new.intro')}</p></div></div>
    {suppliers.length ? <BillForm suppliers={suppliers} supplierId={suppliers.find(s => s.id === query.supplier)?.id ?? ''} today={today} deliveries={deliveries} delivery={delivery} /> : <p className="card">{t('purchases.needSupplier')} {hasPermission(user, 'purchaseOrders.manage') && <Link href="/admin/suppliers">{t('suppliers.add')}</Link>}</p>}</>
}
