// Phone numbers as international digits ("96170123456"), the form WhatsApp links need. People write them every way:
// "70 123 456", "03/123456", "+961 70 123 456", "00961 70123456". A short local number gets Lebanon's code when the
// company is in Lebanon. Empty when it can't be a whole number.
export function internationalPhone(phone: string | null | undefined, country: string): string {
  let digits = String(phone ?? '').replace(/\D/g, '').replace(/^00/, '')
  if (!digits) return ''
  if (country === 'LB' && !/^\s*(\+|00)/.test(String(phone))) {
    if (digits.length <= 9 && digits.startsWith('0')) digits = digits.slice(1)
    if (digits.length <= 8) digits = `961${digits}`
  }
  if (digits.startsWith('9610')) digits = `961${digits.slice(4)}`
  // 961 and 7 digits (03 123456) or 8 (70 123456); fewer or more is a typo.
  if (digits.startsWith('961') && (digits.length < 10 || digits.length > 11)) return ''
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0') ? digits : ''
}
