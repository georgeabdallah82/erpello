import { getCloudflareContext } from '@opennextjs/cloudflare'
import { currentCompany } from '@/lib/company/current'

// A company's files (R2). Every key starts with the company the running code works for, added here and never read from
// an address. So `/api/files/branding/logo.png` means A's logo to A and B's logo to B: there is no address that names
// another company's file.
type Bucket = { get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>; put(key: string, value: ArrayBuffer, options: object): Promise<unknown>; delete(key: string): Promise<void> }
export function fileStore(): Bucket | null {
  try { return ((getCloudflareContext().env as any).FILES as Bucket) ?? null } catch { return null }
}
const SAFE = /^[a-zA-Z0-9][\w.-]*(\/[a-zA-Z0-9][\w.-]*)*$/
export async function companyKey(path: string) {
  if (path.length > 300 || !SAFE.test(path)) throw new Error('Not a file path')
  return `companies/${(await currentCompany()).id}/${path}`
}
export async function readFile(path: string) { const store = fileStore(); return store ? store.get(await companyKey(path)) : null }
export async function writeFile(path: string, data: ArrayBuffer, contentType: string) {
  const store = fileStore()
  if (!store) return false
  await store.put(await companyKey(path), data, { httpMetadata: { contentType } })
  return true
}
export async function removeFile(path: string) { await fileStore()?.delete(await companyKey(path)) }

// What a picture really is, from its first bytes, not from its name. SVG is refused: it can carry scripts.
export function pictureType(data: ArrayBuffer): { type: string; extension: string } | null {
  const b = new Uint8Array(data.slice(0, 12)), text = String.fromCharCode(...b)
  if (b[0] === 0x89 && text.slice(1, 4) === 'PNG') return { type: 'image/png', extension: 'png' }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: 'image/jpeg', extension: 'jpg' }
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return { type: 'image/webp', extension: 'webp' }
  return null
}
