'use client'
import { useState } from 'react'
import { useI18n } from '@/lib/i18n/client'
import { CustomerForm, newCustomer, type Choices } from './customer-form'

export function AddCustomer({ choices }: { choices: Choices }) {
  const { t, locale } = useI18n(), [open, setOpen] = useState(false)
  return <><button type="button" className="btn btn-main" onClick={() => setOpen(true)}>{t('customers.add')}</button>{open && <CustomerForm start={newCustomer(locale)} choices={choices} onClose={() => setOpen(false)} />}</>
}
