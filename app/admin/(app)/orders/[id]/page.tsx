import { getI18n } from '@/lib/i18n/server'
import { OrderView } from '../order-view'

export async function generateMetadata() { return { title: (await getI18n()).t('orders.order') } }
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <OrderView kind="ORDER" id={(await params).id} /> }
