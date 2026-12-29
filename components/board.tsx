import Link from 'next/link'
import { cookies } from 'next/headers'
import { VIEW_COOKIE, asBoard } from '@/lib/board'
import { getI18n } from '@/lib/i18n/server'

// Records in columns, by how far they are. A card opens its record; a column's head opens all of it as a list.
export type Tone = 'plain' | 'wait' | 'soon' | 'bad' | 'ok'
export type BoardCard = { href: string; number: string; name: React.ReactNode; amount: string; note?: React.ReactNode; bad?: boolean; tag?: string | false; by?: string | null; part?: { of: number; done: number; text: string } | false }
export type BoardColumn = { id: string; title: string; tone: Tone; href: string; count: number; sum: string; cards: BoardCard[] }

export const showsBoard = async (query: Record<string, unknown>) => asBoard(query, (await cookies()).get(VIEW_COOKIE)?.value)

export async function Board({ columns, label }: { columns: BoardColumn[]; label: string }) {
  const { t } = await getI18n()
  return <div className="board" role="group" aria-label={label} tabIndex={0}>{columns.map(c => <section key={c.id} data-tone={c.tone} aria-label={c.title}>
    <Link className="board-head" href={c.href}><h2>{c.title}</h2><span>{c.count.toLocaleString('en-US')}</span><strong>{c.sum}</strong></Link>
    {c.cards.length ? <ul>{c.cards.map(r => <li key={r.href}><Link href={r.href}>
      <span className="board-top"><bdi>{r.name}</bdi><strong>{r.amount}</strong></span>
      <span className="board-foot"><span><span className="ltr">{r.number}</span>{r.note && <span className={r.bad ? 'bad' : undefined}>{r.note}</span>}</span>{r.by && <span className="who-by" title={r.by} aria-label={r.by}>{[...r.by][0].toUpperCase()}</span>}</span>
      {r.part && <span className="board-part"><span className="meter"><i style={{ inlineSize: `${Math.min(100, r.part.done / r.part.of * 100)}%` }} /></span>{r.part.text}</span>}
      {r.tag && <span className="pill pill-bad">{r.tag}</span>}
    </Link></li>)}</ul> : <p>{t('board.nothing')}</p>}
    {c.count > c.cards.length && <Link className="board-more" href={c.href}>{t('board.all', { n: c.count.toLocaleString('en-US') })}</Link>}
  </section>)}</div>
}
