import { FIXED_PREFIXES, PAPERS, PAPER_SIZES, PREFIX, cleanPrefix, readsWell, type PaperKind } from '@/lib/papers'
import { db } from '@/lib/prisma'
import { TIMES, type Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// What a company chose for its printed documents (docs/decisions/028-serials-debit-notes-papers.md). Without a row, a document is as Erpello makes it.
const text = (raw: unknown, max: number) => String(raw ?? '').trim().slice(0, max) || null
export const paperOf = (kind: PaperKind) => db.paperSetting.findUnique({ where: { kind } })
export type PaperRow = { kind: PaperKind; prefix: string; usual: string; next: number; title: string | null; titleAr: string | null; note: string | null; noteAr: string | null; signatures: boolean }
export async function paperList(): Promise<PaperRow[]> {
  const kinds = PAPERS.map(p => p.kind), [own, counters] = await Promise.all([db.paperSetting.findMany(), db.counter.findMany({ where: { name: { in: [...kinds] } } })])
  return PAPERS.map(p => { const s = own.find(x => x.kind === p.kind); return { kind: p.kind, prefix: s?.prefix ?? p.prefix, usual: p.prefix, next: (counters.find(c => c.name === p.kind)?.value ?? 0) + 1, title: s?.title ?? null, titleAr: s?.titleAr ?? null, note: s?.note ?? null, noteAr: s?.noteAr ?? null, signatures: s?.signatures ?? false } })
}
// Whether a number starting like this stands in the same list already, made by another kind that used to start so.
async function usedBeside(tx: Tx, kind: PaperKind, prefix: string) {
  const number = { startsWith: `${prefix}-` }
  if (kind === 'customerInvoice' || kind === 'debitNote') return await tx.customerInvoice.count({ where: { number, kind: kind === 'debitNote' ? 'INVOICE' : 'DEBIT_NOTE' } }) > 0
  if (kind === 'salesQuote' || kind === 'salesOrder') return await tx.salesOrder.count({ where: { number, kind: kind === 'salesOrder' ? 'QUOTE' : 'ORDER' } }) > 0
  return false
}
export async function savePaper(input: Record<string, unknown>) {
  const paper = PAPERS.find(p => p.kind === input.kind), prefix = cleanPrefix(input.prefix), next = input.next
  if (!paper) throw userError('error.invalid')
  const { kind } = paper
  if (!PREFIX.test(prefix)) throw userError('papers.err.prefix')
  if (!Number.isInteger(next) || (next as number) < 1 || (next as number) > 99_999_999) throw userError('papers.err.next')
  return db.$transaction(async tx => {
    // One at a time, so two kinds never take the same beginning. Then the counter, as a document that is being made holds it.
    await tx.$queryRaw`SELECT 1 AS ok FROM "CompanyProfile" WHERE "id" = 1 FOR UPDATE`
    const others = await tx.paperSetting.findMany({ where: { kind: { not: kind } }, select: { prefix: true } })
    if (FIXED_PREFIXES.includes(prefix) || PAPERS.some(p => p.kind !== kind && p.prefix === prefix) || others.some(o => o.prefix === prefix)) throw userError('papers.err.taken', 409, undefined, { prefix })
    await tx.$executeRaw`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES (${kind}, 0, now()) ON CONFLICT ("name") DO NOTHING`
    const [{ value }] = await tx.$queryRaw<{ value: number }[]>`SELECT "value" FROM "Counter" WHERE "name" = ${kind} FOR UPDATE`
    if (await usedBeside(tx, kind, prefix)) throw userError('papers.err.taken', 409, undefined, { prefix })
    // Going back would give a number twice.
    if ((next as number) <= value) throw userError('papers.err.back', 409, undefined, { next: value + 1 })
    if ((next as number) > value + 1) await tx.counter.update({ where: { name: kind }, data: { value: (next as number) - 1 } })
    const data = { prefix: prefix === paper.prefix ? null : prefix, title: text(input.title, 60), titleAr: text(input.titleAr, 60), note: text(input.note, 600), noteAr: text(input.noteAr, 600), signatures: input.signatures === true }
    await tx.paperSetting.upsert({ where: { kind }, create: { kind, ...data }, update: data })
    return { kind, prefix, next: next as number }
  }, TIMES)
}
export async function savePaperLook(input: Record<string, unknown>) {
  const paperSize = PAPER_SIZES.find(s => s === input.paperSize), paperColor = String(input.paperColor ?? '').toLowerCase()
  if (!paperSize) throw userError('error.invalid')
  if (!readsWell(paperColor)) throw userError('papers.err.color')
  return db.companyProfile.update({ where: { id: 1 }, data: { paperSize, paperColor, paperLogo: input.paperLogo === true }, select: { paperSize: true, paperColor: true, paperLogo: true } })
}
