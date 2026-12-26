import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ar } from '@/lib/i18n/ar'
import { en } from '@/lib/i18n/en'

// Both languages complete, no text written into a screen, and no left/right layout.   npm run i18n:check
const problems: string[] = []
const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join()
for (const [key, text] of Object.entries(en)) {
  const other = (ar as Record<string, string>)[key]
  if (!other) problems.push(`Arabic is missing: ${key}`)
  else {
    if (holes(text) !== holes(other)) problems.push(`Different {values} in Arabic: ${key}`)
    if (!/[\u0600-\u06ff]/.test(other)) problems.push(`Not Arabic: ${key}`)
  }
}
for (const key of Object.keys(ar)) if (!(key in en)) problems.push(`English is missing: ${key}`)

const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const PHYSICAL_CSS = /(?:^|[;{\s])(?:(?:margin|padding|border)-(?:left|right)|left|right|(?:text-align|float|clear)\s*:\s*(?:left|right)|border-(?:top|bottom)-(?:left|right)-radius)\s*[:;}]?/
const PHYSICAL_STYLE = /\b(?:marginLeft|marginRight|paddingLeft|paddingRight|borderLeft|borderRight)\b|\b(?:left|right)\s*:\s*[\d'"`]|textAlign\s*:\s*['"](?:left|right)/
for (const file of [...walk('app'), ...walk('components')]) {
  readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, '')).split('\n').forEach((line, i) => {
    const at = `${file}:${i + 1}`
    if (file.endsWith('.css') ? PHYSICAL_CSS.test(line) : PHYSICAL_STYLE.test(line)) problems.push(`${at}: use start/end, not left/right`)
    if (!file.endsWith('.tsx')) return
    // Text in an attribute people see or hear. Text between tags is refused by the linter (react/jsx-no-literals).
    const attribute = line.match(/\b(?:title|placeholder|alt|aria-label)="([^"]*[A-Za-z\u0600-\u06ff]{2}[^"]*)"/)
    if (attribute) problems.push(`${at}: text in the screen: "${attribute[1]}"`)
  })
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
console.log(`Language check passed: ${Object.keys(en).length} texts in English and Arabic.`)
