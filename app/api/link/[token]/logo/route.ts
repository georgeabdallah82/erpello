import { route } from '@/lib/api'
import { throughLink } from '@/lib/company/link'
import { getCompanyProfile } from '@/lib/company/profile'
import { readFile } from '@/lib/files'
import { linkOpens } from '@/lib/links-server'

// The company's logo, for whoever has one of its links. No other file of it can be asked for here.
export const GET = route(async (_req: Request, { params }: { params: Promise<{ token: string }> }) => {
  const file = await throughLink((await params).token, ['invoice', 'quote', 'driver'], async to => { const at = await linkOpens(to) && (await getCompanyProfile()).logoFile; return at ? readFile(at).catch(() => null) : null })
  if (!file) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'" } })
})
