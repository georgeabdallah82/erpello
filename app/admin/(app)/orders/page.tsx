import { getI18n } from '@/lib/i18n/server'
import { OrderList, type OrderQuery } from './order-list'

export async function generateMetadata() { return { title: (await getI18n()).t('page.orders') } }
export default async function Page({ searchParams }: { searchParams: Promise<OrderQuery> }) { return <OrderList kind="ORDER" query={await searchParams} /> }
