import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { SheetCard } from '@/components/sheet-card'
import { customerGroups, customerList } from '@/lib/customers'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { priceLists } from '@/lib/price-lists'
import { sellers } from '@/lib/salespeople-server'
import { AddCustomer } from './add-customer'

type Query = { q?: string; group?: string; state?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.customers') } }
export default async function CustomersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('customers.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), off = query.state === 'off', canEdit = hasPermission(user, 'customers.manage'), canList = hasPermission(user, 'priceLists.manage')
  const [groups, lists, people] = await Promise.all([customerGroups(), canEdit && canList ? priceLists() : [], canEdit ? sellers() : []]), group = groups.find(g => g.id === query.group)?.id ?? ''
  const { rows, total, page, pages } = await customerList({ q, groupId: group, ...(off ? { off } : {}), page: Math.trunc(Number(query.page)) || 1, size: 50 }), filtered = !!(q || group || off)
  const link = (p: number) => `/admin/customers?${new URLSearchParams({ ...(q ? { q } : {}), ...(group ? { group } : {}), ...(off ? { state: 'off' } : {}), page: String(p) })}`
  return <><div className="page-head"><div><h1>{t('page.customers')}</h1><p>{t('customers.intro')}</p></div>{canEdit && <AddCustomer choices={{ people, groups: groups.map(g => g.value), lists: lists.map(l => ({ id: l.id, name: l.name })), canGroup: hasPermission(user, 'customerTags.manage'), canList }} />}</div>
    <section className="list">{(rows.length > 0 || filtered) && <Filters action="/admin/customers"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('customers.search.hint')} /></div>
      {groups.length > 0 && <div className="field"><label htmlFor="group">{t('customers.group')}</label><select id="group" name="group" defaultValue={group}><option value="">{t('common.all')}</option>{groups.map(g => <option key={g.id} value={g.id}>{`${g.value} (${g._count.customers})`}</option>)}</select></div>}
      <div className="field"><label htmlFor="state">{t('common.status')}</label><select id="state" name="state" defaultValue={off ? 'off' : ''}><option value="">{t('common.all')}</option><option value="off">{t('locations.offState')}</option></select></div><button className="btn">{t('common.search')}</button></Filters>}
    {rows.length ? <><p className="muted said">{t('customers.count', { count: total })}</p><div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('common.phone')}</th><th>{t('customers.city')}</th><th>{t('customers.groups')}</th><th>{t('customers.list')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(c => <tr key={c.id}>
      <td><Link href={`/admin/customers/${c.id}`}><strong><bdi>{c.name}</bdi></strong></Link><div className="muted"><span className="ltr">{c.code}</span></div></td><td>{c.phone && <span className="ltr">{c.phone}</span>}{c.contact && <div className="muted"><bdi>{c.contact}</bdi></div>}</td><td>{c.addresses[0] && <bdi>{c.addresses[0].city}</bdi>}</td>
      <td>{c.groups.map((g, i) => <span key={g.tag.id}>{i > 0 && t('common.comma')}<bdi>{g.tag.value}</bdi></span>)}</td><td>{c.priceList && <bdi>{c.priceList.name}</bdi>}</td><td><span className={c.active ? 'pill pill-ok' : 'pill'}>{t(c.active ? 'locations.on' : 'locations.offState')}</span></td></tr>)}</tbody></table></div></> : <p className="card">{t(filtered ? 'customers.none' : 'customers.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}</section>
    {canEdit && <SheetCard url="/api/admin/customers/sheet" body={t('customers.sheet.body')} done="customers.imported" />}
  </>
}
