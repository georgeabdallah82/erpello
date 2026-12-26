import Link from 'next/link'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { pageStaff } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'

export default async function Home() {
  const user = await pageStaff(), { t } = await getI18n()
  const setUp = hasPermission(user, 'settings.manage')
  const [profile, people] = setUp ? await Promise.all([getCompanyProfile(), db.user.count({ where: { role: { not: 'CUSTOMER' } } })]) : [null, 0]
  const state = (done: boolean) => <span className={done ? 'pill pill-ok' : 'pill pill-wait'}>{t(done ? 'home.done' : 'home.todo')}</span>
  return <>
    <div className="page-head"><h1>{t('home.hello', { name: user.name })}</h1></div>
    {profile && <section className="card"><h2>{t('home.setup')}</h2><ul className="todo">
      <li><div><h3><Link href="/admin/settings">{t('home.setup.company')}</Link></h3><p className="muted">{t('home.setup.company.body')}</p></div>{state(Boolean(profile.address && profile.phone))}</li>
      <li><div><h3><Link href="/admin/users">{t('home.setup.team')}</Link></h3><p className="muted">{t('home.setup.team.body')}</p></div>{state(people > 1)}</li>
    </ul></section>}
    <section className="card"><h2>{t('home.coming')}</h2><ul className="todo"><li>{t('home.coming.stock')}</li><li>{t('home.coming.sell')}</li><li>{t('home.coming.money')}</li></ul></section>
  </>
}
