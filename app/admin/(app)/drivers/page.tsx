import Link from 'next/link'
import { Denied } from '@/components/denied'
import { LinkButton } from '@/components/link-button'
import { getCompanyProfile } from '@/lib/company/profile'
import { isLocale, messagesFor, translator } from '@/lib/i18n'
import { linkOf } from '@/lib/links-server'
import { internationalPhone } from '@/lib/phone'
import { getI18n } from '@/lib/i18n/server'
import { driverList } from '@/lib/orders-server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { DriverForm } from './driver-form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.drivers') } }
export default async function DriversPage() {
  const user = await pageUser('fulfillments.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), [rows, company] = await Promise.all([driverList(), getCompanyProfile()]), canEdit = hasPermission(user, 'fulfillments.manage')
  const links = new Map(canEdit ? await Promise.all(rows.filter(d => d.active).map(async d => [d.id, await linkOf('driver', d.id)] as const)) : []), theirs = translator(messagesFor(isLocale(company.language) ? company.language : 'en'))
  return <><div className="page-head"><div><h1>{t('page.drivers')}</h1><p>{t('drivers.intro')}</p></div>{canEdit && <DriverForm />}</div>
    {rows.length ? <section className="list"><div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('common.phone')}</th><th>{t('page.deliveries')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(d => <tr key={d.id}><td><bdi>{d.name}</bdi>{!d.active && <> <span className="pill">{t('drivers.off')}</span></>}</td><td>{d.phone ? <a className="ltr" href={`tel:${d.phone}`}>{d.phone}</a> : '–'}</td><td><Link href={`/admin/deliveries?view=all&driver=${d.id}`} aria-label={`${t('drivers.see')}: ${d.name}`}>{t('drivers.see')}</Link></td>{canEdit && <td className="actions">{links.has(d.id) && <LinkButton small name={d.name} link={links.get(d.id)!} message={theirs('share.msg.driver', { name: d.name, company: company.name })} whatsapp={internationalPhone(d.phone, company.country)} />}<DriverForm driver={{ id: d.id, name: d.name, phone: d.phone ?? '', active: d.active }} /></td>}</tr>)}</tbody></table></div></section> : <p className="card">{t('drivers.empty')}</p>}</>
}
