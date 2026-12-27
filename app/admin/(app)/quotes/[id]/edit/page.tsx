import { getI18n } from '@/lib/i18n/server'
import { OrderEditor } from '../../../orders/order-editor'

export async function generateMetadata() { return { title: (await getI18n()).t('quotes.quote') } }
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <OrderEditor kind="QUOTE" id={(await params).id} /> }
