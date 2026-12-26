// Freight, customs and other costs of bringing goods in, split over what was delivered. No database here.
export const SPLITS = ['VALUE', 'QUANTITY'] as const
export type Split = typeof SPLITS[number]
export const MAX_DELIVERIES = 50

// Splits an amount in the proportion of the weights, to the cent: the parts are never negative and always make up the whole.
// Null when nothing has a weight (free goods, split by value).
export function splitAmount(amount: number, weights: number[]): number[] | null {
  const all = weights.reduce((a, b) => a + b, 0)
  if (all <= 0) return null
  let sum = 0, given = 0
  return weights.map(w => { sum += w; const upTo = Math.round(amount * (sum / all)), part = upTo - given; given = upTo; return part })
}
