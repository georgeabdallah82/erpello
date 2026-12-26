import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

// scrypt (N=16384, r=8, p=1): each try needs 16 MiB of memory, which slows down cracking hardware.
const N = 16384, R = 8, P = 1
const PREFIX = `scrypt$${N}$${R}$${P}$`
const derive = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) =>
  scrypt(password, salt, 32, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key))))

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${PREFIX}${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`
}
// With no hash (an unknown email) the same work is still done, so the time taken doesn't tell which emails exist.
export async function verifyPassword(password: string, hash: string | null | undefined) {
  const [salt, key] = hash?.startsWith(PREFIX) ? hash.slice(PREFIX.length).split('$') : []
  const actual = await derive(password, salt ? Buffer.from(salt, 'base64') : Buffer.alloc(16))
  const expected = key ? Buffer.from(key, 'base64') : null
  return !!expected && expected.length === actual.length && timingSafeEqual(actual, expected)
}
