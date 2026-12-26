// How the Worker's schedule (worker.ts) proves to the app that it is the one asking: a signature with AUTH_SECRET that
// is good for a few minutes. No secret of its own to set.
export const JOB_HEADER = 'x-erpello-job'
const GOOD_FOR = 5 * 60_000
const text = (s: string) => new TextEncoder().encode(s)
const key = (secret: string | undefined, use: 'sign' | 'verify') => {
  if (!secret || secret.length < 32) throw new Error('AUTH_SECRET must be set, 32 characters or more')
  return crypto.subtle.importKey('raw', text(`job-pass:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, [use])
}
export async function jobPass(secret: string | undefined, job: string, now = Date.now()) {
  const sign = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret, 'sign'), text(`${job}:${now}`)))
  return `${now}.${[...sign].map(b => b.toString(16).padStart(2, '0')).join('')}`
}
export async function validJobPass(secret: string | undefined, job: string, pass: string | null, now = Date.now()) {
  const [, at, sign] = /^(\d{13})\.([0-9a-f]{64})$/.exec(pass ?? '') ?? []
  if (!at || Math.abs(now - Number(at)) > GOOD_FOR) return false
  return crypto.subtle.verify('HMAC', await key(secret, 'verify'), new Uint8Array(sign.match(/../g)!.map(h => parseInt(h, 16))), text(`${job}:${at}`))
}
export async function requireJob(req: Request, job: string) { if (!await validJobPass(process.env.AUTH_SECRET, job, req.headers.get(JOB_HEADER))) throw new Error('FORBIDDEN') }
