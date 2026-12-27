// Where a record stands on its way: what is behind it, where it is, what is still to come. No database here.
export type Step = { label: string; state: 'done' | 'now' | 'todo' | 'bad' }
// `only`: a stop most records never make (partly paid, on its way). It is shown while the record is there, and not otherwise.
export type Stop = { at: string; label: string; only?: boolean }
// `ended`: the record left the way (cancelled, voided, declined). The first stop and the last one it `reached` stay.
export function stepsOf(way: Stop[], at: string, ended?: { label: string; reached?: string }): Step[] {
  if (ended) {
    const last = Math.max(0, way.findIndex(s => s.at === ended.reached))
    return [...way.slice(0, last + 1).filter(s => !s.only).map(s => ({ label: s.label, state: 'done' as const })), { label: ended.label, state: 'bad' }]
  }
  const here = way.findIndex(s => s.at === at), end = way.length - 1
  if (here < 0) throw new Error(`No step for ${at}`)
  return way.flatMap((s, i) => (s.only && i !== here ? [] : [{ label: s.label, state: i < here || (i === here && i === end) ? 'done' as const : i === here ? 'now' as const : 'todo' as const }]))
}
