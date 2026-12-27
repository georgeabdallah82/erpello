import { getI18n } from '@/lib/i18n/server'
import { OrderEditor } from '../../order-editor'

export async function generateMetadata() { return { title: (await getI18n()).t('orders.order') } }
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <OrderEditor kind="ORDER" id={(await params).id} /> }
