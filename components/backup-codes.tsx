'use client'
import { useI18n } from '@/lib/i18n/client'
import { CopyButton } from '@/components/copy-button'

export function BackupCodes({ codes }: { codes: string[] }) {
  const { t } = useI18n()
  return <><p>{t('login.backup.body')}</p><ul className="codes ltr">{codes.map(c => <li key={c}>{c}</li>)}</ul><CopyButton text={codes.join('\n')} /></>
}
