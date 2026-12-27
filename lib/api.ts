import { isLocale, messagesFor, translator } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { isUniqueConflict } from '@/lib/error-classify'
import { isDatabaseTimeout } from '@/lib/db-timeout'
import type { Limit } from '@/lib/control/limits'
import { UserError, userError } from '@/lib/user-error'

export const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })

// The answer for anything an API route throws, in the person's language.
// `locale`: a private link speaks its customer's language, not the browser's.
export async function errorReply(e: unknown, locale?: unknown): Promise<Response> {
  const { t } = isLocale(locale) ? { t: translator(messagesFor(locale)) } : await getI18n()
  if (e instanceof UserError) return reply({ error: t(e.key, e.vars), ...(e.code ? { code: e.code } : {}) }, e.status)
  const message = e instanceof Error ? e.message : ''
  if (message === 'UNAUTHORIZED') return reply({ error: t('error.signIn'), code: 'SIGN_IN' }, 401)
  if (message === 'FORBIDDEN') return reply({ error: t('error.forbidden') }, 403)
  if (e instanceof Error && e.name === 'TransactionUnavailableError') return reply({ error: t('error.transaction') }, 503)
  if (isDatabaseTimeout(e)) { console.error('[api] database time-out'); return reply({ error: t('error.databaseSlow') }, 503) }
  if (e instanceof SyntaxError || (e instanceof Error && e.name === 'ZodError')) return reply({ error: t('error.invalid') }, 400)
  if (isUniqueConflict(e)) return reply({ error: t('error.duplicate') }, 409)
  console.error('[api]', e)
  return reply({ error: t('error.generic') }, 500)
}
export const route = <A extends unknown[]>(work: (req: Request, ...rest: A) => Promise<Response>) => async (req: Request, ...rest: A) => {
  try { return await work(req, ...rest) } catch (e) { return errorReply(e) }
}
export function refuseOver(limit: Limit) { if (!limit.allowed) throw userError('error.tooMany', 429, 'TOO_MANY', { minutes: Math.ceil(limit.retryAfterSeconds / 60) }) }
