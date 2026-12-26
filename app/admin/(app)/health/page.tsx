import { Denied } from '@/components/denied'
import { control } from '@/lib/control/db'
import { fileStore } from '@/lib/files'
import type { MessageKey } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { db } from '@/lib/prisma'

export async function generateMetadata() { return { title: (await getI18n()).t('health.title') } }
export default async function HealthPage() {
  const user = await pageUser('settings.view')
  if (!user) return <Denied />
  const { t } = await getI18n()
  const works = (p: PromiseLike<unknown>) => Promise.resolve(p).then(() => 'ok' as const, () => 'bad' as const)
  const [controlOk, companyOk, version] = await Promise.all([works(control('SELECT 1')), works(db.setting.count()), control<{ schema_version: string | null }>('SELECT schema_version FROM company WHERE id = $1', [user.access.company.id]).catch(() => [])])
  const rows: [MessageKey, 'ok' | 'bad' | 'missing'][] = [['health.control', controlOk], ['health.company', companyOk], ['health.files', fileStore() ? 'ok' : 'missing']]
  const pill = { ok: 'pill pill-ok', bad: 'pill pill-bad', missing: 'pill pill-wait' }
  return <><div className="page-head"><div><h1>{t('health.title')}</h1><p>{t('health.intro')}</p></div></div>
    <div className="table-wrap"><table><tbody>
      {rows.map(([label, state]) => <tr key={label}><th scope="row">{t(label)}</th><td><span className={pill[state]}>{t(`health.${state}`)}</span></td></tr>)}
      <tr><th scope="row">{t('health.schema')}</th><td className="ltr">{version[0]?.schema_version ?? t('common.none')}</td></tr>
      <tr><th scope="row">{t('health.version')}</th><td className="ltr">{process.env.BUILD_COMMIT?.slice(0, 8) ?? t('common.none')}</td></tr>
    </tbody></table></div></>
}
