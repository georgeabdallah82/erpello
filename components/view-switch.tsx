'use client'
import { Columns3, List } from 'lucide-react'
import Link from 'next/link'
import { useI18n } from '@/lib/i18n/client'
import { VIEW_COOKIE } from '@/lib/board'

// Board or list, on a page that has both. The choice is this browser's, for every such page, and says nothing about a company.
export function ViewSwitch({ base, board, list = `${base}?view=open` }: { base: string; board: boolean; list?: string }) {
  const { t } = useI18n(), keep = (v: string) => { document.cookie = `${VIEW_COOKIE}=${v}; path=/admin; max-age=31536000; samesite=lax` }
  return <nav className="switch" aria-label={t('board.look')}>
    <Link href={`${base}?as=board`} aria-current={board ? 'true' : undefined} onClick={() => keep('board')}><Columns3 size={16} aria-hidden="true" />{t('board.board')}</Link>
    <Link href={list} aria-current={board ? undefined : 'true'} onClick={() => keep('list')}><List size={16} aria-hidden="true" />{t('board.list')}</Link>
  </nav>
}
