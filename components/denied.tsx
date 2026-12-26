import { getI18n } from '@/lib/i18n/server'
export async function Denied() { const { t } = await getI18n(); return <div className="card"><h1>{t('error.denied.title')}</h1><p>{t('error.denied.body')}</p></div> }
