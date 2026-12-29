import type { Prisma } from '@prisma/client'
import { day, readDay } from '@/lib/batches'
import { cleanCode } from '@/lib/codes'
import { hasFeature } from '@/lib/company/features'
import { isUniqueConflict } from '@/lib/error-classify'
import { MAX_CENTS } from '@/lib/money'
import { db } from '@/lib/prisma'
import { TIMES, type Tx } from '@/lib/stock'
import type { Off } from '@/lib/till'
import { userError } from '@/lib/user-error'

// Discount codes for the till: a percentage or an amount off a whole sale. A sale takes a code or a discount given by hand, never
// both. How often a code was used is counted from the sales, with the code held, so its last use goes to one sale.
type Coupon = Prisma.CouponGetPayload<object>
const amount = (raw: unknown, min: number) => { if (!Number.isInteger(raw) || (raw as number) < min || (raw as number) > MAX_CENTS) throw userError('bills.err.amount'); return raw as number }
const dayOr = (raw: unknown) => { if (!raw) return null; const d = readDay(raw); if (!d) throw userError('error.invalid'); return d }

export async function saveCoupon(id: string | null, raw: Record<string, unknown>) {
  const code = cleanCode(raw.code), percent = Number(raw.percent ?? 0), startsOn = dayOr(raw.startsOn), endsOn = dayOr(raw.endsOn), maxUses = raw.maxUses ? Number(raw.maxUses) : null
  if (!/^[A-Z0-9-]{3,30}$/.test(code)) throw userError('coupons.err.code')
  if (raw.percent ? !(percent >= 0.01 && percent <= 100) : !raw.amount) throw userError('coupons.err.off')
  if (maxUses !== null && !(Number.isInteger(maxUses) && maxUses > 0 && maxUses <= 1_000_000)) throw userError('coupons.err.uses')
  if (startsOn && endsOn && startsOn > endsOn) throw userError('coupons.err.days')
  const data = { percentBps: raw.percent ? Math.round(percent * 100) : null, amount: raw.percent ? null : amount(raw.amount, 1), minTotal: amount(raw.minTotal ?? 0, 0), maxUses, oncePerCustomer: raw.oncePerCustomer === true, startsOn, endsOn, active: raw.active !== false }
  try {
    if (!id) return await db.coupon.create({ data: { ...data, code } })
    return await db.$transaction(async tx => {
      const was = await hold(tx, id)
      if (!was) throw userError('coupons.err.gone', 404)
      // A code people already used keeps its name: receipts carry it.
      if (was.code !== code && await tx.order.count({ where: { couponId: id } })) throw userError('coupons.err.used', 409)
      return tx.coupon.update({ where: { id }, data: { ...data, code } })
    }, TIMES)
  } catch (e) { if (isUniqueConflict(e)) throw userError('coupons.err.taken', 409, undefined, { code }); throw e }
}
async function hold(tx: Tx, id: string) { await tx.$queryRaw`SELECT 1 AS ok FROM "Coupon" WHERE "id" = ${id} FOR UPDATE`; return tx.coupon.findUnique({ where: { id } }) }

const offOf = (c: Coupon): NonNullable<Off> => ({ percent: c.percentBps ? c.percentBps / 100 : null, amount: c.amount, min: c.minTotal })
// Whether this code can be used now, by this customer. In a sale, `tx` holds it until the sale is saved.
export async function couponFor(raw: unknown, customerId: string | null, today: string, tx?: Tx): Promise<{ id: string; code: string; off: NonNullable<Off> }> {
  const own = tx ?? db, code = cleanCode(raw)
  if (!(await own.companyProfile.findUniqueOrThrow({ where: { id: 1 }, select: { tillCodes: true } })).tillCodes || !await hasFeature('coupons')) throw userError('coupons.err.offNow', 409)
  const found = await own.coupon.findUnique({ where: { code } }), c = found && tx ? await hold(tx, found.id) : found
  if (!c || !c.active) throw userError('coupons.err.unknown', 409, undefined, { code })
  if (c.startsOn && day(c.startsOn) > today) throw userError('coupons.err.early', 409, undefined, { code })
  if (c.endsOn && day(c.endsOn) < today) throw userError('coupons.err.over', 409, undefined, { code })
  if (c.maxUses !== null && await own.order.count({ where: { couponId: c.id } }) >= c.maxUses) throw userError('coupons.err.allUsed', 409, undefined, { code })
  if (c.oncePerCustomer) {
    if (!customerId) throw userError('coupons.err.who', 409, undefined, { code })
    if (await own.order.count({ where: { couponId: c.id, userId: customerId } })) throw userError('coupons.err.again', 409, undefined, { code })
  }
  return { id: c.id, code: c.code, off: offOf(c) }
}

export async function couponList() {
  const [rows, used] = await Promise.all([db.coupon.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }], take: 500 }), db.order.groupBy({ by: ['couponId'], where: { couponId: { not: null } }, _count: true, _sum: { discountTotal: true } })]), of = new Map(used.map(u => [u.couponId, u]))
  return rows.map(c => ({ id: c.id, code: c.code, percent: c.percentBps ? c.percentBps / 100 : null, amount: c.amount, minTotal: c.minTotal, maxUses: c.maxUses, oncePerCustomer: c.oncePerCustomer, startsOn: c.startsOn ? day(c.startsOn) : '', endsOn: c.endsOn ? day(c.endsOn) : '', active: c.active, used: of.get(c.id)?._count ?? 0, given: of.get(c.id)?._sum.discountTotal ?? 0 }))
}
export type CouponRow = Awaited<ReturnType<typeof couponList>>[number]
