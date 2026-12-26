import { control } from '@/lib/control/db'

// Public: only whether Erpello answers and which version runs. Nothing about companies.
export async function GET() {
  const ok = await control('SELECT 1').then(() => true, () => false)
  return Response.json({ ok, commit: process.env.BUILD_COMMIT || null }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
