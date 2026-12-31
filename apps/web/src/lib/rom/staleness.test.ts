import { beforeEach, describe, expect, it, vi } from 'vitest'

// Staleness is the mechanism that keeps every character's generated artifacts in
// step with the app: characterStaleTargets/isCharacterStale decide WHAT is out of
// date (shared by detection, the Refresh table and the selective refresh), and
// refreshAllAssets converges it (migrate + regenerate exactly the affected
// artifacts). With the fail-loud v16 runtime, a bug here strands users on old
// scripts that error — so the judgment and the convergence both get tests.
//
// Same in-memory fs + Tauri mocks as project-files.test.ts.

const files = new Map<string, string | Uint8Array>()
const dirs = new Set<string>()

function norm(p: string): string {
  let s = p.replace(/\\/g, '/')
  while (s.endsWith('/')) s = s.slice(0, -1)
  return s
}
function addDir(p: string): void {
  let path = norm(p)
  while (path && path !== '/') {
    dirs.add(path)
    const idx = path.lastIndexOf('/')
    path = idx > 0 ? path.slice(0, idx) : ''
  }
}

vi.mock('@tauri-apps/api/path', () => ({ appLocalDataDir: async () => '/appdata' }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '0.0.0' }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async () => null,
  isTauri: () => false,
  convertFileSrc: (p: string) => p,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('@tauri-apps/plugin-fs', () => ({
  async exists(p: string) {
    p = norm(p)
    return files.has(p) || dirs.has(p)
  },
  async mkdir(p: string) {
    addDir(p)
  },
  async readTextFile(p: string) {
    p = norm(p)
    const v = files.get(p)
    if (v == null) throw new Error(`ENOENT ${p}`)
    return typeof v === 'string' ? v : new TextDecoder().decode(v)
  },
  async writeTextFile(p: string, c: string) {
    files.set(norm(p), c)
  },
  async readFile(p: string) {
    p = norm(p)
    const v = files.get(p)
    if (v == null) throw new Error(`ENOENT ${p}`)
    return typeof v === 'string' ? new TextEncoder().encode(v) : v
  },
  async writeFile(p: string, b: Uint8Array) {
    files.set(norm(p), b)
  },
  async remove(p: string, opts?: { recursive?: boolean }) {
    p = norm(p)
    files.delete(p)
    dirs.delete(p)
    if (opts?.recursive) {
      for (const k of [...files.keys()]) if (k.startsWith(`${p}/`)) files.delete(k)
      for (const k of [...dirs]) if (k.startsWith(`${p}/`)) dirs.delete(k)
    }
  },
  // The atomic JSON writes (write temp + rename over target) need a real rename.
  async rename(a: string, b: string) {
    a = norm(a)
    b = norm(b)
    const remap = (k: string) => b + k.slice(a.length)
    for (const k of [...files.keys()]) {
      if (k === a || k.startsWith(`${a}/`)) {
        files.set(remap(k), files.get(k)!)
        files.delete(k)
      }
    }
    for (const k of [...dirs]) {
      if (k === a || k.startsWith(`${a}/`)) {
        dirs.delete(k)
        dirs.add(remap(k))
      }
    }
  },
  async stat(p: string) {
    p = norm(p)
    return { isDirectory: dirs.has(p), isFile: files.has(p), mtime: new Date(0), birthtime: new Date(0) }
  },
  async readDir(p: string) {
    p = norm(p)
    if (!dirs.has(p)) throw new Error(`ENOTDIR ${p}`)
    const prefix = `${p}/`
    const out = new Map<string, { name: string; isFile: boolean; isDirectory: boolean }>()
    for (const k of files.keys()) {
      if (!k.startsWith(prefix)) continue
      const rest = k.slice(prefix.length)
      const name = rest.split('/')[0]
      const isFile = !rest.includes('/')
      if (!out.has(name)) out.set(name, { name, isFile, isDirectory: !isFile })
    }
    for (const k of dirs) {
      if (!k.startsWith(prefix)) continue
      const name = k.slice(prefix.length).split('/')[0]
      if (!out.has(name)) out.set(name, { name, isFile: false, isDirectory: true })
    }
    return [...out.values()]
  },
}))

import { CHARACTER_SCHEMA_VERSION, RUNTIME_VERSION, characterSchema, defaultSections, newId } from '@dth/rom'
import * as storage from './storage'
import * as api from './api'

beforeEach(() => {
  files.clear()
  dirs.clear()
  api.setActiveProjectDir('')
})

// --- The pure judgment ------------------------------------------------------

// dthRelease/generatedDthVersion are dotted version strings (poseAssetCsvEra
// compares them numerically; '2.4.3' is the first breaking era).
const APP = {
  schema: CHARACTER_SCHEMA_VERSION,
  runtime: RUNTIME_VERSION,
  dthRelease: '2.4.3',
  csvFingerprint: 'current',
}
const BOTH = { hasDazLibrary: true, hasDthRelease: true, dimManifestsFolder: '' }

function status(patch: Partial<api.CharacterAssetStatus> = {}): api.CharacterAssetStatus {
  return {
    projectId: '/games/P',
    project: 'P',
    character: 'C',
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    runtimeVersion: RUNTIME_VERSION,
    generatedDthVersion: APP.dthRelease,
    generatedCsvFingerprint: APP.csvFingerprint,
    hasScene: true,
    scanDimPath: '',
    ...patch,
  }
}

describe('characterStaleTargets / isCharacterStale', () => {
  it('a fully current character is not stale in any artifact', () => {
    expect(api.characterStaleTargets(status(), APP, BOTH)).toEqual({
      schema: false,
      runtime: false,
      csv: false,
    })
    expect(api.isCharacterStale(status(), APP, BOTH)).toBe(false)
  })

  it('an older definition schema flags schema', () => {
    const t = api.characterStaleTargets(status({ schemaVersion: CHARACTER_SCHEMA_VERSION - 1 }), APP, BOTH)
    expect(t).toEqual({ schema: true, runtime: false, csv: false })
  })

  it('a missing or older script runtime flags runtime — only with a DAZ library', () => {
    expect(api.characterStaleTargets(status({ runtimeVersion: null }), APP, BOTH).runtime).toBe(true)
    expect(
      api.characterStaleTargets(status({ runtimeVersion: RUNTIME_VERSION - 1 }), APP, BOTH).runtime,
    ).toBe(true)
    // No DAZ library → there are no scripts to judge; runtime must NOT flag.
    expect(
      api.characterStaleTargets(status({ runtimeVersion: null }), APP, {
        ...BOTH,
        hasDazLibrary: false,
      }).runtime,
    ).toBe(false)
  })

  it('a script whose baked scan arming differs from the DIM setting flags runtime', () => {
    const DIM = 'C:/DAZ 3D/Install Manager/ManifestFiles'
    const withDim = { ...BOTH, dimManifestsFolder: DIM }
    // Script generated before the setting existed → scans nothing → regenerate.
    expect(api.characterStaleTargets(status({ scanDimPath: '' }), APP, withDim).runtime).toBe(true)
    // Script baked for a folder that MOVED → it reads a dead product database
    // and would replace good results with all-unmatched noise → regenerate.
    expect(
      api.characterStaleTargets(status({ scanDimPath: 'D:/old/ManifestFiles' }), APP, withDim)
        .runtime,
    ).toBe(true)
    // Matching arming (case/slash-insensitively) is current.
    expect(
      api.characterStaleTargets(
        status({ scanDimPath: 'c:\\daz 3d\\install manager\\manifestfiles\\' }),
        APP,
        withDim,
      ).runtime,
    ).toBe(false)
    // Setting cleared while the script still scans → also stale.
    expect(api.characterStaleTargets(status({ scanDimPath: DIM }), APP, BOTH).runtime).toBe(true)
    // Without a DAZ library there are no scripts to judge, arming included.
    expect(
      api.characterStaleTargets(status({ scanDimPath: '' }), APP, {
        ...withDim,
        hasDazLibrary: false,
      }).runtime,
    ).toBe(false)
  })

  it('another CSV fingerprint flags csv alone, and only with a DTH release configured', () => {
    // '' = generated before the stamp existed.
    for (const generatedCsvFingerprint of ['older', '']) {
      const old = status({ generatedCsvFingerprint })
      expect(api.characterStaleTargets(old, APP, BOTH)).toEqual({
        schema: false,
        runtime: false,
        csv: true,
      })
      expect(api.characterStaleTargets(old, APP, { ...BOTH, hasDthRelease: false }).csv).toBe(false)
      expect(api.characterStaleTargets({ ...old, hasScene: false }, APP, BOTH).csv).toBe(false)
    }
  })

  it('a different CSV era flags csv — only with a DTH release configured', () => {
    // '' era (never generated) vs the 2.4.3 era → stale.
    expect(api.characterStaleTargets(status({ generatedDthVersion: '' }), APP, BOTH).csv).toBe(true)
    // A newer release in the SAME era (2.4.10 ≥ 2.4.3, no breaking version
    // between) is NOT stale — eras, not exact versions, drive regeneration.
    expect(
      api.characterStaleTargets(status({ generatedDthVersion: '2.4.10' }), APP, BOTH).csv,
    ).toBe(false)
    // Without a configured release the era can't be compared → not flagged.
    expect(
      api.characterStaleTargets(status({ generatedDthVersion: '' }), APP, {
        ...BOTH,
        hasDthRelease: false,
      }).csv,
    ).toBe(false)
  })

  it('a scene-less character never flags runtime/csv — it generates nothing yet', () => {
    // No script, no CSV provenance — exactly the state a sceneless create leaves.
    const sceneless = status({ hasScene: false, runtimeVersion: null, generatedDthVersion: '' })
    expect(api.characterStaleTargets(sceneless, APP, BOTH)).toEqual({
      schema: false,
      runtime: false,
      csv: false,
    })
    // Its definition schema still counts (a re-save migration needs no scene).
    expect(
      api.characterStaleTargets(
        status({ hasScene: false, schemaVersion: CHARACTER_SCHEMA_VERSION - 1 }),
        APP,
        BOTH,
      ).schema,
    ).toBe(true)
  })

  it('isCharacterStale is the OR of the three targets', () => {
    expect(api.isCharacterStale(status({ schemaVersion: 1 }), APP, BOTH)).toBe(true)
    expect(api.isCharacterStale(status({ runtimeVersion: null }), APP, BOTH)).toBe(true)
    expect(api.isCharacterStale(status({ generatedDthVersion: '' }), APP, BOTH)).toBe(true)
  })
})

// --- The convergence (refreshAllAssets orchestration) ------------------------

/** Seed a project with one character. `stale` writes it at the previous schema
 *  version (parseCharacter migrates it in-memory; refresh re-saves it current).
 *  JCM/GEN/PHY stay disabled so generation needs no preset measurement — only
 *  the CSV is producible in this mock environment (no DAZ library configured). */
async function seedProject(dir: string, name: string, opts: { stale: boolean }): Promise<string> {
  await storage.createProjectManifest(dir, name)
  await storage.rememberRecent(`${dir}/${name}.dcsp`, name)
  const sections = defaultSections()
  sections.JCM.enabled = false
  sections.FBM.enabled = true
  sections.FBM.groups = [
    {
      id: 'g',
      label: '',
      suffix: 'centre',
      method: 'individual',
      calculateFrom: 'default',
      poses: [{ id: 'p', name: 'BodyTone', morphs: [], boneScaleRef: false }],
    },
  ]
  const c = characterSchema.parse({
    id: newId(),
    name: `${name}Char`,
    genesis: 'G9',
    gender: 'female',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    sections,
  })
  // Persist the schema version EXPLICITLY: characterSchema defaults it to 1 (a
  // schemaVersion-less legacy file reads as v1), so a plain parse-and-stringify
  // would seed every character as maximally stale.
  const persisted = {
    ...c,
    schemaVersion: opts.stale ? CHARACTER_SCHEMA_VERSION - 1 : CHARACTER_SCHEMA_VERSION,
  }
  addDir(`${dir}/${name}Char`)
  files.set(`${dir}/${name}Char/${name}Char.json`, JSON.stringify(persisted))
  return `${dir}/${name}Char/${name}Char.json`
}

describe('refreshAllAssets', () => {
  it('targeted refresh: regenerates only the stale character, skips the fresh one, and converges', async () => {
    const staleJson = await seedProject('/games/Old', 'Old', { stale: true })
    await seedProject('/games/New', 'New', { stale: false })

    const summary = await api.refreshAllAssets()

    // Only the stale character was touched; the fresh one was skipped.
    expect(summary.skipped).toBe(1)
    expect(summary.total).toBe(1)
    expect(summary.counts.migrated).toBe(1)
    const touched = summary.results.map((r) => r.character)
    expect(touched).toEqual(['OldChar'])

    // Convergence: the re-saved definition now carries the current schema —
    // a second detection run sees nothing stale.
    const saved = JSON.parse(files.get(norm(staleJson)) as string)
    expect(saved.schemaVersion).toBe(CHARACTER_SCHEMA_VERSION)
    const report = await api.detectAssetVersions()
    expect(report.staleCount).toBe(0)
    expect(report.refreshNeeded).toBe(false)
  })

  it('forced full refresh: nothing stale → every character regenerates, none skipped', async () => {
    await seedProject('/games/A', 'A', { stale: false })
    await seedProject('/games/B', 'B', { stale: false })

    const summary = await api.refreshAllAssets()

    expect(summary.skipped).toBe(0)
    expect(summary.total).toBe(2)
    expect(summary.counts.migrated).toBe(0) // schemas were already current
    expect(summary.results.map((r) => r.character).sort()).toEqual(['AChar', 'BChar'])
  })

  it('a vanished project SURFACES as "(project unreachable)" and never aborts the sweep', async () => {
    await seedProject('/games/Good', 'Good', { stale: false })
    // A recents entry whose folder doesn't exist: readManifest now throws a
    // typed error for it, so the sweep reports the project instead of silently
    // counting it as "0 characters" (the old dead branch).
    await storage.rememberRecent('/gone/Ghost/Ghost.dcsp', 'Ghost')

    const summary = await api.refreshAllAssets()

    // The reachable project still got processed (forced full refresh — nothing stale).
    expect(summary.results.some((r) => r.character === 'GoodChar' && r.ok)).toBe(true)
    const ghost = summary.results.find((r) => r.character === '(project unreachable)')
    expect(ghost).toBeDefined()
    expect(ghost!.ok).toBe(false)
    expect(ghost!.project).toBe('/gone/Ghost')
    expect(summary.failed).toBe(1)
  })

  it('a torn character definition surfaces as an "(unreadable)" failure row', async () => {
    await seedProject('/games/Good', 'Good', { stale: false })
    addDir('/games/Good/Torn')
    files.set('/games/Good/Torn/Torn.json', '{ "id": "torn-mid')

    const summary = await api.refreshAllAssets()

    const torn = summary.results.find((r) => r.character === '(unreadable) Torn.json')
    expect(torn).toBeDefined()
    expect(torn!.ok).toBe(false)
    expect(torn!.detail).toMatch(/JSON/i)
    // The healthy character still refreshed.
    expect(summary.results.some((r) => r.character === 'GoodChar' && r.ok)).toBe(true)
  })

  it('a NEWER-build definition is a reset candidate (not a failure); resetTooNew downgrades it in place', async () => {
    // Seed a character saved by a build with a HIGHER schema than this one, plus a
    // field this build's schema never knew — the exact dev situation (ran a
    // schema-bump branch, then went back to an older build).
    const dir = '/games/Future'
    await storage.createProjectManifest(dir, 'Future')
    await storage.rememberRecent(`${dir}/Future.dcsp`, 'Future')
    const sections = defaultSections()
    sections.JCM.enabled = false
    sections.FBM.enabled = true
    sections.FBM.groups = [
      {
        id: 'g',
        label: '',
        suffix: 'centre',
        method: 'individual',
        calculateFrom: 'default',
        poses: [{ id: 'p', name: 'BodyTone', morphs: [], boneScaleRef: false }],
      },
    ]
    const c = characterSchema.parse({
      id: newId(),
      name: 'FutureChar',
      genesis: 'G9',
      gender: 'female',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      sections,
    })
    const jsonPath = `${dir}/FutureChar/FutureChar.json`
    addDir(`${dir}/FutureChar`)
    files.set(
      jsonPath,
      JSON.stringify({ ...c, schemaVersion: CHARACTER_SCHEMA_VERSION + 1, aFutureField: { x: 1 } }),
    )

    // A plain refresh must NOT touch it — it's a reset CANDIDATE, surfaced in
    // `tooNew`, never a hard failure, and left byte-for-byte on disk.
    const detected = await api.refreshAllAssets()
    expect(detected.tooNew).toHaveLength(1)
    expect(detected.tooNew[0].character).toBe('FutureChar')
    expect(detected.tooNew[0].storedVersion).toBe(CHARACTER_SCHEMA_VERSION + 1)
    expect(detected.counts.reset).toBe(0)
    expect(detected.results.some((r) => r.character.includes('FutureChar'))).toBe(false)
    const untouched = JSON.parse(files.get(norm(jsonPath)) as string)
    expect(untouched.schemaVersion).toBe(CHARACTER_SCHEMA_VERSION + 1)
    expect(untouched.aFutureField).toBeDefined()

    // The explicit reset downgrades it in place: stamped at the current schema,
    // the unknown newer field dropped, and it regenerates like any character.
    const reset = await api.refreshAllAssets({ resetTooNew: true })
    expect(reset.counts.reset).toBe(1)
    expect(reset.tooNew).toHaveLength(0)
    expect(reset.results.some((r) => r.character === 'FutureChar' && r.ok)).toBe(true)
    const downgraded = JSON.parse(files.get(norm(jsonPath)) as string)
    expect(downgraded.schemaVersion).toBe(CHARACTER_SCHEMA_VERSION)
    expect(downgraded.aFutureField).toBeUndefined()
  })
})
