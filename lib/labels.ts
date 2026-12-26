import { code128Bars } from '@/lib/code128'

// Label sizes: the common A4 sticker sheets, which fill the page edge to edge, and small label printers (one label on
// each printed page).
export const LABEL_LAYOUTS = {
  a4_24: { paper: 'A4', page: 'A4', cols: 3, w: 70, h: 37, perPage: 24 },
  a4_40: { paper: 'A4', page: 'A4', cols: 4, w: 52.5, h: 29.7, perPage: 40 },
  roll_40x30: { paper: '40 x 30 mm', page: '40mm 30mm', cols: 1, w: 40, h: 30, perPage: 1 },
  roll_50x30: { paper: '50 x 30 mm', page: '50mm 30mm', cols: 1, w: 50, h: 30, perPage: 1 },
  roll_58x40: { paper: '58 x 40 mm', page: '58mm 40mm', cols: 1, w: 58, h: 40, perPage: 1 },
} as const
export type LabelLayoutKey = keyof typeof LABEL_LAYOUTS
export const MAX_EACH = 500, MAX_LABELS = 5000

// The labels split into printed pages.
export function labelPages<T>(labels: T[], layout: LabelLayoutKey): T[][] {
  const per = LABEL_LAYOUTS[layout].perPage, pages: T[][] = []
  for (let i = 0; i < labels.length; i += per) pages.push(labels.slice(i, i + per))
  return pages
}
// How wide the thinnest bar prints, in mm. Under about 0.25 mm phone cameras struggle.
// The empty space barcodes need at each side is part of the barcode itself, so a small label can go near its edge.
export const sideMm = (layout: LabelLayoutKey) => (LABEL_LAYOUTS[layout].h < 32 ? 1.5 : 2.5)
export const moduleWidthMm = (code: string, layout: LabelLayoutKey) => (LABEL_LAYOUTS[layout].w - 2 * sideMm(layout)) / code128Bars(code).width
