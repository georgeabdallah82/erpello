import { lineAmounts } from '@/lib/receivables'
import { share, type Pack } from '@/lib/packs'

// Promotions at the till, worked out the same way on the screen, on the server, and without internet. No database here.
// A line has one promotion at most, and gets the one that takes the most off. See docs/decisions/027-salespeople-promotions-points.md.
export const PROMO_KINDS = ['PERCENT', 'BUY_GET'] as const
export type PromoKind = typeof PROMO_KINDS[number]
export const ALL_DAYS = 127, WHOLE_DAY = 1440
export type Promo = { id: string; name: string; kind: PromoKind; percentBps: number; buyCount: number | null; getCount: number | null; everything: boolean; products: string[]; categories: string[]; startsOn: string; endsOn: string; days: number; fromMinute: number; toMinute: number }

// The day, weekday (0: Sunday) and minute it is somewhere.
export type Clock = { day: string; weekday: number; minute: number }
export function clockIn(timeZone: string, at: Date): Clock {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(x => [x.type, x.value])), day = `${p.year}-${p.month}-${p.day}`
  return { day, weekday: new Date(`${day}T00:00:00Z`).getUTCDay(), minute: Number(p.hour) * 60 + Number(p.minute) }
}
export const isOn = (p: Promo, now: Clock) => (!p.startsOn || p.startsOn <= now.day) && (!p.endsOn || now.day <= p.endsOn) && (p.days & (1 << now.weekday)) !== 0 && p.fromMinute <= now.minute && now.minute < p.toMinute

export type PromoLine = { productId: string; categories: string[]; quantity: number; unitPrice: number; pack: Pack | null; measure: string; lowered: boolean }
export type Cut = { id: string; name: string; cut: number }
const covers = (p: Promo, l: PromoLine) => p.everything || p.products.includes(l.productId) || l.categories.some(c => p.categories.includes(c))
const worth = (l: PromoLine) => lineAmounts({ ...l, discountBps: 0, vatBps: 0 }, true).total

// Buy some, get the cheapest ones off: counted over all the lines it covers, in whole pieces. Packs, and goods by weight or length, don't count.
function buyGet(p: Promo, lines: PromoLine[], open: number[]): Map<number, number> {
  const mine = open.filter(i => lines[i].measure === 'PIECE' && !lines[i].pack && covers(p, lines[i])), pieces = mine.reduce((n, i) => n + lines[i].quantity, 0)
  let free = Math.floor(pieces / (p.buyCount! + p.getCount!)) * p.getCount!
  const cuts = new Map<number, number>()
  for (const i of [...mine].sort((a, b) => lines[a].unitPrice - lines[b].unitPrice || a - b)) {
    const n = Math.min(free, lines[i].quantity), cut = share(n * lines[i].unitPrice, p.percentBps, 10_000)
    free -= n; if (cut) cuts.set(i, cut)
  }
  return cuts
}
// What each line gets off, or nothing. A price someone lowered by hand gets no promotion.
export function promote(lines: PromoLine[], promos: Promo[], now: Clock): (Cut | null)[] {
  const live = promos.filter(p => isOn(p, now)).sort((a, b) => (a.id < b.id ? -1 : 1)), result: (Cut | null)[] = lines.map(() => null), sum = (cuts: Map<number, number>) => [...cuts.values()].reduce((a, b) => a + b, 0)
  let open = lines.map((_, i) => i).filter(i => !lines[i].lowered)
  const percent = (i: number) => live.filter(p => p.kind === 'PERCENT' && covers(p, lines[i])).map(p => ({ id: p.id, name: p.name, cut: share(worth(lines[i]), p.percentBps, 10_000) })).reduce<Cut | null>((best, c) => (c.cut > (best?.cut ?? 0) ? c : best), null)
  // Of the "buy some" ones, the best first, and only where it beats the plain percentages on all the lines it counts.
  for (let left = live.filter(p => p.kind === 'BUY_GET'); left.length;) {
    const [best] = left.map(p => ({ p, cuts: buyGet(p, lines, open), counted: open.filter(i => lines[i].measure === 'PIECE' && !lines[i].pack && covers(p, lines[i])) })).map(x => ({ ...x, gain: sum(x.cuts) - x.counted.reduce((n, i) => n + (percent(i)?.cut ?? 0), 0) })).sort((a, b) => b.gain - a.gain || (a.p.id < b.p.id ? -1 : 1))
    if (best.gain <= 0) break
    for (const [i, cut] of best.cuts) result[i] = { id: best.p.id, name: best.p.name, cut }
    open = open.filter(i => !best.counted.includes(i)); left = left.filter(p => p !== best.p)
  }
  for (const i of open) result[i] = percent(i)
  return result
}
