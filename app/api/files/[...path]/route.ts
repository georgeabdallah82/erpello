import { route } from '@/lib/api'
import { requireStaff } from '@/lib/auth'
import { readFile } from '@/lib/files'

// A file of the signed-in person's own company (lib/files.ts). Never public and never kept by a shared cache.
export const GET = route(async (_req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  await requireStaff()
  const file = await readFile((await params).path.join('/')).catch(() => null)
  if (!file) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'" } })
})
