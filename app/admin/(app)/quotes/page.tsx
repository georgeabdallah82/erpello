import { getI18n } from '@/lib/i18n/server'
import { OrderList, type OrderQuery } from '../orders/order-list'

export async function generateMetadata() { return { title: (await getI18n()).t('page.quotes') } }
export default async function Page({ searchParams }: { searchParams: Promise<OrderQuery> }) { return <OrderList kind="QUOTE" query={await searchParams} /> }
