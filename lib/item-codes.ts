// The barcodes an item has besides its main one, each on the piece or on one of its packs (docs/decisions/017-barcodes.md).
// No database here.
export type ItemCode = { code: string; pack: string | null }
export type StoredCode = { code: string; variantId: string | null; packName: string | null }
export const MAX_CODES = 100

export const codesFor = (rows: StoredCode[], variantId: string | null): ItemCode[] => rows.filter(r => r.variantId === variantId).map(r => ({ code: r.code, pack: r.packName }))
// In a spreadsheet's cell: "5281234567896 | Box: 15281234567893". The same whatever order they were saved in.
export const codesText = (codes: ItemCode[]) => codes.map(c => (c.pack ? `${c.pack}: ${c.code}` : c.code)).sort().join(' | ')
export const parseCodes = (raw: string): ItemCode[] => raw.split(/[|\n]/).map(x => x.trim()).filter(Boolean).map(x => { const [, pack, code] = /^(.*\S)\s*:\s+(\S.*)$/.exec(x) ?? []; return pack ? { code, pack } : { code: x, pack: null } })
