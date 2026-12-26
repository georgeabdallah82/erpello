import type { MessageKey, Vars } from '@/lib/i18n'

// An error meant for the person using the screen: a message key (lib/i18n), translated when it is answered. Any other
// error is logged on the server and answered with a general message, so a database or code error never reaches a page.
export class UserError extends Error {
  constructor(readonly key: MessageKey, readonly status = 400, readonly code?: string, readonly vars?: Vars) { super(key); this.name = 'UserError' }
}
export const userError = (key: MessageKey, status?: number, code?: string, vars?: Vars) => new UserError(key, status, code, vars)
