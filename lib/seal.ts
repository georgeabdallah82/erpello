import { createHash } from 'node:crypto'

// Encrypts what must never be readable from a copy of a database: two-step secrets and each company's database address.
// AES-256-GCM. The purpose and the owner (a company or person id) are bound in, so a sealed value copied to another
// company's row, or used for another purpose, does not open.
//
// - DATA_ENCRYPTION_KEY: the key new values are sealed with (32 characters or more).
// - DATA_ENCRYPTION_KEY_PREVIOUS: during a key change, the key(s) being retired, comma-separated. Still readable.
export type SealPurpose = 'two-step' | 'company-database' | 'payment-gateway'
type Key = { id: string; material: string }

const keyId = (material: string) => createHash('sha256').update(`data-key-id:${material}`).digest('hex').slice(0, 12)
const parse = (raw: string | undefined): Key[] => String(raw || '').split(',').map(s => s.trim()).filter(Boolean).map(material => {
  if (material.length < 32) throw new Error('Encryption keys must be at least 32 characters')
  return { id: keyId(material), material }
})
function keys() {
  const current = parse(process.env.DATA_ENCRYPTION_KEY)[0]
  if (!current) throw new Error('DATA_ENCRYPTION_KEY is required')
  return { current, all: [current, ...parse(process.env.DATA_ENCRYPTION_KEY_PREVIOUS)] }
}
const aesKey = (key: Key, purpose: SealPurpose, use: 'encrypt' | 'decrypt') =>
  crypto.subtle.importKey('raw', new Uint8Array(createHash('sha256').update(`data-encryption:${purpose}:${key.material}`).digest()), 'AES-GCM', false, [use])
const bound = (purpose: SealPurpose, owner: string) => new TextEncoder().encode(`${purpose}:${owner}`)

export async function seal(purpose: SealPurpose, owner: string, text: string) {
  const { current } = keys()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(purpose, owner) }, await aesKey(current, purpose, 'encrypt'), new TextEncoder().encode(text))
  return `v1.${current.id}.${Buffer.from(iv).toString('base64url')}.${Buffer.from(data).toString('base64url')}`
}

// The text, or null when it can't be opened (another key, another owner, or changed).
export async function open(purpose: SealPurpose, owner: string, sealed: string | null | undefined): Promise<string | null> {
  const [version, id, iv, data] = String(sealed || '').split('.')
  if (version !== 'v1' || !iv || !data) return null
  const key = keys().all.find(k => k.id === id)
  if (!key) return null
  try {
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(Buffer.from(iv, 'base64url')), additionalData: bound(purpose, owner) }, await aesKey(key, purpose, 'decrypt'), new Uint8Array(Buffer.from(data, 'base64url')))
    return new TextDecoder().decode(text)
  } catch { return null }
}
