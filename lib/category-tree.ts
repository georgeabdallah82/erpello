// Categories inside categories, up to three deep: Suit > Tuxedo. A product in one is also in those above it, so choosing Suit
// anywhere finds everything under it.
export const CATEGORY_DEPTH = 3, INSIDE = ' > '
export type CategoryRow = { id: string; name: string; parentId?: string | null }
// `path`: its name with those above it, which tells two of the same name apart. `depth`: 0 at the top.
export type Category = { id: string; name: string; parentId: string | null; path: string; depth: number }

// In the order of a tree: each one followed by what is inside it, by name.
export function categoryTree(rows: CategoryRow[]): Category[] {
  const known = new Set(rows.map(r => r.id)), inside = new Map<string | null, CategoryRow[]>()
  for (const r of rows) { const at = r.parentId && known.has(r.parentId) ? r.parentId : null; inside.set(at, [...(inside.get(at) ?? []), r]) }
  const walk = (parentId: string | null, above: string, depth: number): Category[] => (inside.get(parentId) ?? []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .flatMap(r => { const path = above ? `${above}${INSIDE}${r.name}` : r.name; return [{ id: r.id, name: r.name, parentId, path, depth }, ...walk(r.id, path, depth + 1)] })
  return walk(null, '', 0)
}
// Those above one, the nearest first.
export function above(rows: CategoryRow[], id: string): string[] {
  const of = new Map(rows.map(r => [r.id, r.parentId])), found: string[] = []
  for (let at = of.get(id); at && !found.includes(at); at = of.get(at)) found.push(at)
  return found
}
export const below = (rows: CategoryRow[], id: string) => rows.filter(r => above(rows, r.id).includes(id)).map(r => r.id)
export const withAbove = (rows: CategoryRow[], ids: string[]) => [...new Set(ids.flatMap(id => [id, ...above(rows, id)]))]
// Without those that are only there because something inside them is.
export const deepest = (rows: CategoryRow[], ids: string[]) => { const over = new Set(ids.flatMap(id => above(rows, id))); return ids.filter(id => !over.has(id)) }
