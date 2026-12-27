'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { CustomerForm, type Choices, type CustomerFields } from '../customer-form'

export function CustomerActions({ customer, choices }: { customer: CustomerFields; choices: Choices }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [open, setOpen] = useState<'edit' | 'delete' | null>(null), [error, setError] = useState('')
  const remove = async () => { setError(''); const res = await run('/api/admin/customers', 'DELETE', { id: customer.id }); if (!res.ok) return setError(res.error ?? ''); router.push('/admin/customers'); router.refresh() }
  return <><button type="button" className="btn btn-main" onClick={() => setOpen('edit')}>{t('common.edit')}</button><button type="button" className="btn btn-danger" onClick={() => { setError(''); setOpen('delete') }}>{t('common.delete')}</button>
    {open === 'edit' && <CustomerForm start={customer} choices={choices} onClose={() => setOpen(null)} />}
    {open === 'delete' && <Confirm title={t('locations.delete', { name: customer.name })} body={t('customers.delete.body')} action={t('common.delete')} busy={busy} error={error} onYes={remove} onClose={() => setOpen(null)} />}{confirm}</>
}
