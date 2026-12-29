import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { LISTS, LIST_NEEDS, printed, printedLabel, taxLabel, taxName } from '@/lib/lists'
import { listRows, taxes } from '@/lib/lists-server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { RowButton } from './forms'

// The short lists: one page for each, all alike.
type At = { params: Promise<{ list: string }> }
const kindOf = async (params: At['params']) => { const { list } = await params; return LISTS.find(k => k === list) }
export async function generateMetadata({ params }: At) { const kind = await kindOf(params); return kind ? { title: (await getI18n()).t(`page.${kind}`) } : {} }
export default async function ListPage({ params }: At) {
  const kind = await kindOf(params)
  if (!kind) notFound()
  const user = await pageUser('settings.view'), need = LIST_NEEDS[kind]
  if (!user || (need && !hasPermission(user, need))) return <Denied />
  const { t, locale } = await getI18n(), [rows, all] = await Promise.all([listRows(kind), taxes()]), canEdit = hasPermission(user, 'settings.manage'), money = (n: number) => formatMoney(n, locale)
  const taxed = kind === 'taxes', fees = kind === 'fees', ways = kind === 'delivery-types', worth = fees || kind === 'discount-reasons'
  return <><div className="page-head"><div><h1>{t(`page.${kind}`)}</h1><p>{t(`smallLists.intro.${kind}`)}</p></div>{canEdit && <RowButton kind={kind} taxes={all} />}</div>
    {!canEdit && <p className="note">{t('company.readOnly')}</p>}
    {rows.length ? <section className="list"><div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th>{taxed && <><th className="num">{t('smallLists.percent')}</th><th>{t('taxes.printName')}</th></>}{fees && <><th className="num">{t('fees.amount')}</th><th>{t('import.col.tax')}</th><th>{t('fees.when')}</th></>}{ways && <th className="num">{t('deliveryTypes.price')}</th>}<th className="num">{t(`smallLists.used.${kind}`)}</th>{worth && <th className="num">{t(fees ? 'fees.brought' : 'reasons.given')}</th>}<th>{t('common.status')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td><strong><bdi>{taxed ? taxName(t, r) : r.name}</bdi></strong></td>
        {taxed && <><td className="num"><span className="ltr">{`${r.bps! / 100}%`}</span></td><td><bdi>{printedLabel(t, { bps: r.bps!, name: printed({ name: r.name, printName: r.printName ?? null }) })}</bdi></td></>}
        {fees && <><td className="num">{r.amount ? money(r.amount) : <span className="ltr">{`${r.bps! / 100}%`}</span>}</td><td><bdi>{taxLabel(t, all.find(x => x.id === (r.taxId ?? 'vat'))!)}</bdi></td><td>{t(r.always ? 'fees.always' : 'fees.chosen')}</td></>}
        {ways && <td className="num">{r.price ? money(r.price) : t('deliveryTypes.free')}</td>}<td className="num">{r.used.toLocaleString('en-US')}</td>{worth && <td className="num">{money(r.worth ?? 0)}</td>}
        <td><span className={r.active ? 'pill pill-ok' : 'pill'}>{t(r.active ? 'smallLists.on' : 'smallLists.off')}</span></td>{canEdit && <td className="actions"><RowButton kind={kind} taxes={all} row={r} /></td>}</tr>)}</tbody></table></div></section> : <p className="card">{t(`smallLists.empty.${kind}`)}</p>}
  </>
}
