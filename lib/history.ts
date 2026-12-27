import { db } from '@/lib/prisma'

// What happened to a record, from the activity log. `about`: the record itself first, then what belongs to it. The page gives only
// what its reader may open: this checks no permission.
export type About = { entity: string; id: string; href?: string }
export type Happened = { id: string; at: Date; who: string | null; action: string; number: string | null; href: string | null; reason: string | null; times: number }
type Logged = { id: string; createdAt: Date; actorId: string | null; actor: { name: string } | null; action: string; entity: string; entityId: string | null; metadataJson: string | null }

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
function read(json: string | null) { try { const m = JSON.parse(json ?? '{}'); return { number: text(m?.number), reason: text(m?.reason) } } catch { return { number: null, reason: null } } }
// The same thing done again and again by one person (counting, item after item) is one line.
export function tell(rows: Logged[], about: About[]): Happened[] {
  const [own] = about, told: Happened[] = []; let last = ''
  for (const r of rows) {
    const other = about.find(a => a.entity === r.entity && a.id === r.entityId && a !== own), { number, reason } = read(r.metadataJson), same = [r.action, r.actorId, r.entityId, reason].join('|')
    if (same === last) { told[told.length - 1].times++; continue }
    told.push({ id: r.id, at: r.createdAt, who: r.actor?.name ?? null, action: r.action, number: other ? number : null, href: other?.href ?? null, reason, times: 1 }); last = same
  }
  return told
}
export async function historyOf(about: About[], take = 200) {
  const rows = await db.auditLog.findMany({ where: { OR: about.map(a => ({ entity: a.entity, entityId: a.id })) }, include: { actor: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: take + 1 })
  return { told: tell(rows.slice(0, take), about), more: rows.length > take }
}
