import { getI18n } from '@/lib/i18n/server'
import { OrderEditor } from '../../orders/order-editor'

export async function generateMetadata() { return { title: (await getI18n()).t('quotes.add') } }
export default async function Page({ searchParams }: { searchParams: Promise<{ customer?: string }> }) { return <OrderEditor kind="QUOTE" customerId={String((await searchParams).customer ?? '')} /> }
