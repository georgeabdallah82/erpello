// The top of a chart's scale, in cents: a round amount above the highest one, whose quarters are round too.
export function niceTop(highest: number) {
  for (let ten = 400; ; ten *= 10) for (const step of [1, 2, 2.5, 5]) if (ten * step >= highest && ten * step % 400 === 0) return ten * step
}
