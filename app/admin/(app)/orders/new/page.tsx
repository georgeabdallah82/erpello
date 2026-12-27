import { getI18n } from '@/lib/i18n/server'
import { OrderEditor } from '../order-editor'

export async function generateMetadata() { return { title: (await getI18n()).t('orders.add') } }
export default async function Page({ searchParams }: { searchParams: Promise<{ customer?: string }> }) { return <OrderEditor kind="ORDER" customerId={String((await searchParams).customer ?? '')} /> }
