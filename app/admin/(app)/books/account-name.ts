import { hasMessage, type MessageKey } from '@/lib/i18n'

// The accounts Erpello made are named in the reader's language; one the company adds keeps the name it was given.
export const accountName = (t: (key: MessageKey) => string, a: { systemKey: string | null; name: string }) => { const key = `account.${a.systemKey}`; return a.systemKey && hasMessage(key) ? t(key) : a.name }
