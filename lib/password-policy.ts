import type { MessageKey } from '@/lib/i18n'

// One rule for every new password. This is
// checked whenever a password is set: joining, a reset or a change.
// - 12 to 128 characters.
// - Never one of the most common passwords (checked without capitals, and with trailing digits or ! removed), the
//   product's name, one character repeated, or the email's own name.

export const MAX_PASSWORD = 128
export const MIN_PASSWORD = 12

const COMMON = new Set([
  'password', 'passw0rd', 'p@ssword', 'p@ssw0rd', 'password1', 'qwerty', 'qwertyuiop', 'azerty', 'asdfgh', 'asdfghjkl', 'zxcvbnm',
  'letmein', 'welcome', 'admin', 'administrator', 'root', 'login', 'master', 'secret', 'changeme', 'default', 'monkey', 'dragon',
  'football', 'baseball', 'sunshine', 'iloveyou', 'princess', 'shadow', 'superman', 'batman', 'trustno1', 'starwars', 'whatever',
  'freedom', 'hello', 'charlie', 'michael', 'jennifer', 'jordan', 'hunter', 'ranger', 'buster', 'soccer', 'hockey', 'killer',
  'lebanon', 'beirut', 'erpello', 'shop', 'store', 'online', 'customer', 'manager', 'cashier', 'staff',
  'abc', 'abcd', 'abcdef', 'abcdefg', 'abcdefgh', 'aaaaaa', 'qazwsx', 'qwe', 'qweasd', 'zaq1zaq1', '1q2w3e4r', '1qaz2wsx',
])
const SEQUENCES = ['0123456789012345678901234567890', '9876543210987654321098765432109', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm']

export function passwordProblem(password: string, email?: string | null): MessageKey | null {
  if (password.length < MIN_PASSWORD) return 'password.short'
  if (password.length > MAX_PASSWORD) return 'password.long'
  const lower = password.toLowerCase()
  const core = lower.replace(/[\d!@#$%^&*._-]+$/, '')
  if (COMMON.has(lower) || COMMON.has(core)) return 'password.common'
  if (/^(.)\1+$/.test(password) || SEQUENCES.some(s => s.includes(lower))) return 'password.simple'
  const name = String(email || '').toLowerCase().split('@')[0].replace(/[^a-z0-9]/g, '')
  if (name.length >= 4 && lower.replace(/[^a-z0-9]/g, '').includes(name)) return 'password.email'
  return null
}
