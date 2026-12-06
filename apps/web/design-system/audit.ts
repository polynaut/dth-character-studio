// The Audit page's list on stdout, for a terminal or an agent without a browser.
//   pnpm audit:design-system                    totals and a per-file count
//   pnpm audit:design-system settings export    every hit in files whose path contains an argument
//   pnpm audit:design-system --json             every hit as JSON
import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { auditDrift, DRIFT_KINDS, isProductSource, type Drift } from './lib/drift.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const args = process.argv.slice(2)
const json = args.includes('--json')
const filters = args.filter((a) => !a.startsWith('--')).map((a) => a.replaceAll('\\', '/'))

const paths = globSync(['apps/web/src/**/*.tsx', 'packages/ui/src/**/*.tsx'], { cwd: root })
  .map((p) => p.replaceAll('\\', '/'))
  .filter(isProductSource)
const all = auditDrift(Object.fromEntries(paths.map((p) => [p, readFileSync(root + p, 'utf8')])))
const hits = filters.length ? all.filter((h) => filters.some((f) => h.file.includes(f))) : all

const count = (list: Drift[], kind: Drift['kind']) => list.filter((h) => h.kind === kind).length

if (json) {
  console.log(JSON.stringify(hits, null, 2))
} else {
  const byFile = new Map<string, Drift[]>()
  for (const h of hits) byFile.set(h.file, [...(byFile.get(h.file) ?? []), h])
  const rows = [...byFile.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))

  console.log(`${hits.length} hits in ${rows.length} of ${paths.length} files scanned`)
  console.log(DRIFT_KINDS.map((k) => `${k} ${count(hits, k)}`).join(' · '))
  for (const [file, list] of rows) {
    const kinds = DRIFT_KINDS.filter((k) => count(list, k)).map((k) => `${k} ${count(list, k)}`)
    console.log(`\n${String(list.length).padStart(4)}  ${file}  (${kinds.join(', ')})`)
    if (filters.length) for (const h of list) console.log(`      ${h.file}:${h.line}  ${h.kind.padEnd(11)}  ${h.match}`)
  }
}
