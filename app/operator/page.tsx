import { redirect } from 'next/navigation'
import { allCompanies, currentOperator, recentLog } from '@/lib/control/operators'
import { SCHEMA_VERSION } from '@/lib/generated/schema-version'
import { formatDateTime, hasMessage } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { Companies } from './companies'

// For whoever runs Erpello: every company, their modules, and the way into each.
const ZONE = 'Asia/Beirut'
export async function generateMetadata() { return { title: (await getI18n()).t('operator.title') } }
export default async function OperatorPage() {
  const operator = await currentOperator()
  if (!operator) redirect('/operator/login')
  const { t, locale } = await getI18n(), [companies, log] = await Promise.all([allCompanies(), recentLog()])
  return <Companies email={operator.email} rows={companies.map(c => ({ id: c.id, name: c.name, on: c.status === 'active', owner: c.owner_email ?? '', people: c.people, modules: c.modules, off: c.off, canary: c.is_canary, database: c.failed ? 'failed' : c.schema_version === SCHEMA_VERSION ? 'current' : 'behind', added: formatDateTime(c.created_at, locale, ZONE) }))}
    log={log.map(l => { const key = `operator.log.${l.action}`; return { id: l.id, what: hasMessage(key) ? t(key) : l.action, company: l.company ?? '', who: l.email ?? '', when: formatDateTime(l.created_at, locale, ZONE) } })} />
}
