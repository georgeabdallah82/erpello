import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { ProductEditor } from '../product-editor'
import { editorLists } from '../lists'

export async function generateMetadata() { return { title: (await getI18n()).t('products.add') } }
export default async function NewProductPage() {
  if (!await pageUser('products.manage')) return <Denied />
  return <ProductEditor initial={null} canEdit {...await editorLists()} />
}
