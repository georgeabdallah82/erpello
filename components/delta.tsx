import { inUnits, scaleOf } from '@/lib/measures'
import type { Translate } from '@/lib/i18n'

// How much more or less: "+12", or "-0.25 kg". The sign stays with its number in Arabic too.
export function Delta({ t, n, measure }: { t: Translate; n: number; measure: string }) {
  return <span className="delta"><span className="ltr">{n > 0 ? '+' : ''}{inUnits(n, measure)}</span>{scaleOf(measure) !== 1 && ` ${t(`measure.${measure as 'KG'}`)}`}</span>
}
