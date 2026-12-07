// The Audit page's list on stdout, for a terminal or an agent without a browser.
//   pnpm audit:design-system                    totals and a per-file count
//   pnpm audit:design-system settings export    every hit in files whose path contains an argument
//   pnpm audit:design-system --json             every hit as JSON
//   pnpm audit:design-system --allowed          the named exceptions (`ds-allow: reason`) instead of the drift
//   pnpm audit:design-system --check            the same list, and exit 1 when there is any drift (the CI gate)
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
const audit = auditDrift(Object.fromEntries(paths.map((p) => [p, readFileSync(root + p, 'utf8')])))
const showAllowed = args.includes('--allowed')
const all = showAllowed ? audit.allowed : audit.drift
const hits = filters.length ? all.filter((h) => filters.some((f) => h.file.includes(f))) : all

const count = (list: Drift[], kind: Drift['kind']) => list.filter((h) => h.kind === kind).length

if (json) {
  console.log(JSON.stringify(hits, null, 2))
} else {
  const byFile = new Map<string, Drift[]>()
  for (const h of hits) byFile.set(h.file, [...(byFile.get(h.file) ?? []), h])
  const rows = [...byFile.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))

  console.log(`${hits.length} ${showAllowed ? 'named exceptions' : 'hits'} in ${rows.length} of ${paths.length} files scanned`)
  console.log(DRIFT_KINDS.map((k) => `${k} ${count(hits, k)}`).join(' · '))
  for (const [file, list] of rows) {
    const kinds = DRIFT_KINDS.filter((k) => count(list, k)).map((k) => `${k} ${count(list, k)}`)
    console.log(`\n${String(list.length).padStart(4)}  ${file}  (${kinds.join(', ')})`)
    if (filters.length || showAllowed)
      for (const h of list)
        console.log(`      ${h.file}:${h.line}  ${h.kind.padEnd(11)}  ${h.match}${h.allowed ? `  (${h.allowed})` : ''}`)
  }
  if (!showAllowed && !filters.length) console.log(`\n${audit.allowed.length} named exceptions (--allowed lists them)`)
}

// The CI gate. Drift in the whole tree fails it, whatever the filters show.
if (args.includes('--check') && audit.drift.length > 0) {
  console.error(
    `
Design system drift: ${audit.drift.length} hit(s). Use the kit and the tokens (packages/ui/README.md), ` +
      'or mark a real exception with a `ds-allow: <reason>` comment on the line.',
  )
  process.exit(1)
}
