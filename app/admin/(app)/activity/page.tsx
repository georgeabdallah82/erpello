import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, hasMessage } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { db } from '@/lib/prisma'

const SIZE = 50
export async function generateMetadata() { return { title: (await getI18n()).t('activity.title') } }
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ page?: string; who?: string }> }) {
  if (!await pageUser('activity.view')) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams
  const people = await db.user.findMany({ where: { role: { not: 'CUSTOMER' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const who = people.some(p => p.id === query.who) ? query.who! : ''
  const where = who ? { actorId: who } : {}
  const [total, profile] = await Promise.all([db.auditLog.count({ where }), getCompanyProfile()])
  const pages = Math.max(1, Math.ceil(total / SIZE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1))
  const rows = await db.auditLog.findMany({ where, include: { actor: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * SIZE, take: SIZE })
  // The person an entry is about, when it isn't the one who did it.
  const about = new Map(people.map(p => [p.id, p.name]))
  const link = (p: number) => `/admin/activity?page=${p}${who ? `&who=${who}` : ''}`
  return <><div className="page-head"><div><h1>{t('activity.title')}</h1><p>{t('activity.intro')}</p></div></div>
    <form className="row" action="/admin/activity"><div className="field"><label htmlFor="who">{t('activity.person')}</label><select id="who" name="who" defaultValue={who}><option value="">{t('common.all')}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div><button className="btn">{t('common.continue')}</button></form>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('activity.who')}</th><th>{t('activity.what')}</th></tr></thead><tbody>{rows.map(r => {
      const key = `action.${r.action}`
      return <tr key={r.id}><td>{formatDateTime(r.createdAt, locale, profile.timeZone)}</td><td>{r.actor?.name ?? t('common.system')}</td><td>{hasMessage(key) ? t(key) : r.action}{r.entity === 'User' && r.entityId !== r.actorId && r.entityId && about.has(r.entityId) && <span className="muted">{`: ${about.get(r.entityId)}`}</span>}</td></tr>
    })}</tbody></table></div> : <p className="card">{t('activity.empty')}</p>}
    {pages > 1 && <nav className="row" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}
  </>
}
