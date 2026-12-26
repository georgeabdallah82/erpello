import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { pictureType, writeFile } from '@/lib/files'
import { userError } from '@/lib/user-error'

const MAX = 5 * 1024 * 1024

// Stores one photo and gives back its path. It shows on the product once the product is saved.
export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  if (Number(req.headers.get('content-length') || 0) > MAX) throw userError('products.err.photoSize', 413)
  const data = await req.arrayBuffer()
  if (data.byteLength > MAX) throw userError('products.err.photoSize', 413)
  const picture = pictureType(data)
  if (!picture) throw userError('company.logo.type')
  const path = `products/${crypto.randomUUID()}.${picture.extension}`
  if (!await writeFile(path, data, picture.type)) throw userError('company.logo.storage', 503)
  await audit(actor.id, 'product.photo_uploaded', 'Product', undefined, { path })
  return reply({ path }, 201)
})
