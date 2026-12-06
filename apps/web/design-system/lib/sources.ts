import { isProductSource } from './drift.ts'

const app = import.meta.glob<string>('../../src/**/*.tsx', { query: '?raw', import: 'default' })
const kit = import.meta.glob<string>('../../../../packages/ui/src/**/*.tsx', { query: '?raw', import: 'default' })

let cached: Promise<Record<string, string>> | undefined

/** Product sources by repo-relative path (`apps/web/src/...`, `packages/ui/src/...`). */
export function loadSources(): Promise<Record<string, string>> {
  cached ??= (async () => {
    const entries = [...Object.entries(app), ...Object.entries(kit)].filter(([k]) => isProductSource(k))
    const loaded = await Promise.all(entries.map(async ([k, load]) => [k, await load()] as const))
    return Object.fromEntries(
      loaded.map(([k, src]) => [k.replace(/^(\.\.\/)+/, k.includes('packages/') ? '' : 'apps/web/'), src]),
    )
  })()
  return cached
}
