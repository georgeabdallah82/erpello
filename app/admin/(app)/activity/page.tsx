import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { ERPELLO, activity } from '@/lib/activity'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, hasMessage } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'

export async function generateMetadata() { return { title: (await getI18n()).t('activity.title') } }
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ page?: string; who?: string }> }) {
  if (!await pageUser('activity.view')) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams
  const [{ rows, who, page, pages, byErpello, people, names: about }, profile] = await Promise.all([activity({ who: query.who, page: Math.trunc(Number(query.page)) || 1, size: 50 }), getCompanyProfile()])
  const link = (p: number) => `/admin/activity?page=${p}${who ? `&who=${who}` : ''}`
  return <><div className="page-head"><div><h1>{t('activity.title')}</h1><p>{t('activity.intro')}</p></div></div>
    <section className="list"><Filters action="/admin/activity"><div className="field"><label htmlFor="who">{t('activity.person')}</label><select id="who" name="who" key={who} defaultValue={who}><option value="">{t('activity.everyone')}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}{byErpello > 0 && <option value={ERPELLO}>{'Erpello'}</option>}</select></div><button className="btn">{t('entries.show')}</button></Filters>
    {byErpello > 0 && who !== ERPELLO && <p className="muted said">{t('activity.byErpello', { count: byErpello })} <Link href={`/admin/activity?who=${ERPELLO}`}>{t('activity.byErpello.see')}</Link></p>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('activity.who')}</th><th>{t('activity.what')}</th></tr></thead><tbody>{rows.map(r => {
      const key = `action.${r.action}`
      return <tr key={r.id}><td>{formatDateTime(r.createdAt, locale, profile.timeZone)}</td><td>{r.actor?.name ?? t('common.system')}</td><td>{hasMessage(key) ? t(key) : r.action}{r.entity === 'User' && r.entityId !== r.actorId && r.entityId && about.has(r.entityId) && <span className="muted">{`: ${about.get(r.entityId)}`}</span>}</td></tr>
    })}</tbody></table></div> : <p className="card">{t('activity.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
