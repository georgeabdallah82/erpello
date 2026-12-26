import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Fails if anything of the source business is in Erpello: its name, address, phone numbers or ids.   npm run brand:check
// Only documents that describe the source, or say to stay away from it, may name it.
const MAY_NAME_IT = [/^ERPELLO-PROMPT\.md$/, /^CLAUDE\.md$/, /^SETUP\.md$/, /^docs\//, /^scripts\/brand-check\.mjs$/, /^tests\/checks\.test\.ts$/]
const FORBIDDEN = [/yalla[\s._-]*haul/i, /يلا\s*هول/, /\+?961[\s-]*79[\s-]*137[\s-]*663/, /\bYH[-_][A-Z0-9]/, /\becommerce-pro\b/i]

export function findBrand(path, text) {
  if (MAY_NAME_IT.some(p => p.test(path))) return []
  const hits = FORBIDDEN.some(p => p.test(path)) ? [`${path}: in the file name`] : []
  text.split('\n').forEach((line, i) => { if (FORBIDDEN.some(p => p.test(line))) hits.push(`${path}:${i + 1}: ${line.trim().slice(0, 120)}`) })
  return hits
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  const hits = files.flatMap(f => { try { return findBrand(f, readFileSync(f, 'latin1').includes('\0') ? '' : readFileSync(f, 'utf8')) } catch { return [] } })
  if (hits.length) { console.error(`Another business's name or details found:\n${hits.join('\n')}`); process.exit(1) }
  console.log(`Brand check passed: ${files.length} files.`)
}
