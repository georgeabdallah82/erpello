import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { applyImport, previewImport } from '@/lib/product-import'
import { summary, type Options } from '@/lib/product-sheet'
import { MAX_FILE_BYTES, readTable } from '@/lib/table-file'
import { userError } from '@/lib/user-error'

// The body is the file. Without ?stamp it answers what importing would do, row by row, and saves nothing. With the
// stamp of that answer it works everything out again and saves it, if it still comes out the same.
export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  const query = new URL(req.url).searchParams, mode = query.get('mode')
  const options: Options = { mode: mode === 'new' || mode === 'update' ? mode : 'all', asDraft: query.get('draft') !== '0', newCategories: query.get('categories') === '1' }
  if (options.newCategories && !hasPermission(actor, 'collections.manage')) throw new Error('FORBIDDEN')
  if (Number(req.headers.get('content-length') || 0) > MAX_FILE_BYTES) throw userError('import.err.size', 413)
  const table = await readTable(new Uint8Array(await req.arrayBuffer())), stamp = query.get('stamp')
  if (stamp === null) {
    const { sheet, plan, stamp } = await previewImport(table, options)
    return reply({ entries: plan.entries, summary: summary(plan.entries), ignored: sheet.ignored, stock: sheet.stock, newCategories: plan.newCategories, stamp })
  }
  const result = await applyImport(table, options, stamp)
  await audit(actor.id, 'product.imported', 'Product', undefined, { ...result, rows: table.rows.length, options })
  return reply(result)
})
