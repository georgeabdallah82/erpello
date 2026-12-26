// 2-step login: after the password, a 6-digit code from an authenticator app. Standard "TOTP" codes (RFC 6238): a new
// one every 30 seconds, made from a secret the app and Erpello share. A lost phone is covered by backup codes, shown
// once and each good once. The secret is kept encrypted (lib/seal.ts).

const subtle = globalThis.crypto.subtle
const STEP_SECONDS = 30
const DIGITS = 6
export const BACKUP_CODE_COUNT = 10
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(bytes: Uint8Array) {
  let bits = 0, value = 0, out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(text: string): Uint8Array<ArrayBuffer> | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '')
  if (!clean || /[^A-Z2-7]/.test(clean)) return null
  let bits = 0, value = 0
  const out: number[] = []
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch)
    bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return new Uint8Array(out)
}

export const newSecret = () => base32Encode(globalThis.crypto.getRandomValues(new Uint8Array(20)))
export const timeStep = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS)

// The code for one 30-second step (RFC 4226 HOTP with the step as the counter).
export async function totpAt(secret: string, step: number, digits = DIGITS) {
  const key = base32Decode(secret)
  if (!key) throw new Error('Invalid 2-step secret')
  const counter = new Uint8Array(8)
  for (let i = 7, n = step; i >= 0; i--, n = Math.floor(n / 256)) counter[i] = n & 255
  const hmacKey = await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const mac = new Uint8Array(await subtle.sign('HMAC', hmacKey, counter))
  const offset = mac[mac.length - 1] & 15
  const binary = ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3]
  return String(binary % 10 ** digits).padStart(digits, '0')
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// The step a typed code belongs to: this one, or one either side for a phone clock a little
// off. A step at or before `lastStep` was already used to sign in, so its code is refused.
export async function matchTotp(secret: string, code: string, nowMs: number, lastStep: number | null) {
  const typed = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(typed)) return null
  const now = timeStep(nowMs)
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep != null && step <= lastStep) continue
    if (sameText(await totpAt(secret, step), typed)) return step
  }
  return null
}

// A code the app showed for a step that was already used (typed again by mistake): refused, but
// worth a clearer message than "not right".
export async function alreadyUsedTotp(secret: string, code: string, nowMs: number, lastStep: number | null) {
  const typed = code.replace(/\s/g, '')
  if (lastStep == null || !/^\d{6}$/.test(typed)) return false
  const now = timeStep(nowMs)
  for (const step of [now, now - 1, now + 1]) if (step <= lastStep && sameText(await totpAt(secret, step), typed)) return true
  return false
}

// The link authenticator apps open ("otpauth://"), also what the QR code holds.
export function otpauthUri(issuer: string, account: string, secret: string) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`
}

// ---- Backup codes: "k7m2-p9qx", kept as SHA-256 hashes ----

const BACKUP_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export function newBackupCodes(count = BACKUP_CODE_COUNT) {
  return Array.from({ length: count }, () => {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8))
    const chars = Array.from(bytes, b => BACKUP_ALPHABET[b % BACKUP_ALPHABET.length]).join('')
    return `${chars.slice(0, 4)}-${chars.slice(4)}`
  })
}

export const normalizeBackupCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '')

export async function hashBackupCode(code: string) {
  const digest = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(`backup:${normalizeBackupCode(code)}`)))
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}

// The saved hash a typed backup code matches, or '' (codes are 8 letters and digits).
export async function matchBackupCode(code: string, hashes: string[]) {
  if (normalizeBackupCode(code).length !== 8) return ''
  const hash = await hashBackupCode(code)
  return hashes.find(h => sameText(h, hash)) || ''
}
