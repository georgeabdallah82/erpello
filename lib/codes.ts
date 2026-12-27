// Discount codes and gift card codes as people type and scan them. No database here: used on the screen and on the server.
export const cleanCode = (raw: unknown) => String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 30)
export const cleanCard = (raw: unknown) => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40)
export const MIN_CARD = 10
// Letters and digits nobody mistakes for one another: 16 of them can't be guessed.
const SIGNS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export function newCardCode() {
  let out = ''
  while (out.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && out.length < 16) out += SIGNS[b % 31]
  return out
}
export const showCard = (code: string) => code.match(/.{1,4}/g)?.join('-') ?? ''
