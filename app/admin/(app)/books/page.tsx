import Link from 'next/link'
import { Denied } from '@/components/denied'
import { trialBalance } from '@/lib/accounting'
import { balances, leftOut } from '@/lib/accounting-server'
import { lastRun } from '@/lib/accounting-sync'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { accountName } from './account-name'
import { RunButton } from './run-button'

export async function generateMetadata() { return { title: (await getI18n()).t('page.books') } }
export default async function BooksPage() {
  const user = await pageUser('accounting.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), [all, run, missing, { timeZone, currency }] = await Promise.all([balances(), lastRun(), leftOut(), getCompanyProfile()])
  const { rows, debit, credit } = trialBalance(all.filter(a => a.debit || a.credit)), money = (n: number) => n ? formatMoney(n, locale, currency) : ''
  return <><div className="page-head"><div><h1>{t('page.books')}</h1><p>{t('books.intro')}</p></div>{hasPermission(user, 'accounting.manage') && <RunButton />}</div>
    <p className="note">{t('books.soFar')}</p>
    <p className="muted">{run ? t('books.ran', { when: formatDateTime(run.ranAt, locale, timeZone) }) : t('books.neverRan')}</p>
    {missing.noCost.total > 0 && <section className="card stack"><h2>{t('books.noCost', { n: missing.noCost.total })}</h2><p>{t('books.noCost.body')}</p>
      <ul className="plain-list">{missing.noCost.items.map(p => <li key={p.id}>{hasPermission(user, 'products.view') ? <Link href={`/admin/products/${p.id}`}><bdi>{p.name}</bdi></Link> : <bdi>{p.name}</bdi>}</li>)}</ul>{missing.noCost.total > missing.noCost.items.length && <p className="muted">{t('books.noCost.more', { n: missing.noCost.total - missing.noCost.items.length })}</p>}</section>}
    {missing.tooLarge > 0 && <p className="note note-bad">{t('books.tooLarge', { n: missing.tooLarge })}</p>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('books.code')}</th><th>{t('books.account')}</th><th>{t('books.type')}</th><th className="num">{t('books.debit')}</th><th className="num">{t('books.credit')}</th></tr></thead>
      <tbody>{rows.map(a => <tr key={a.id}><td><span className="ltr">{a.code}</span></td><td><Link href={`/admin/books/entries?account=${encodeURIComponent(a.id)}`}><bdi>{accountName(t, a)}</bdi></Link></td><td>{t(`books.type.${a.type}`)}</td><td className="num">{money(a.debit)}</td><td className="num">{money(a.credit)}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={3} scope="row">{t('books.total')}</th><td className="num"><strong>{formatMoney(debit, locale, currency)}</strong></td><td className="num"><strong>{formatMoney(credit, locale, currency)}</strong></td></tr></tfoot></table></div> : <p className="card">{t('books.empty')}</p>}
  </>
}
