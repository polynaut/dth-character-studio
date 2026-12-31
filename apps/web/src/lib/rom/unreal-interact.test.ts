import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  UNREAL_INTERACT_UPLUGIN,
  UNREAL_INTERACT_VERSION,
  interactOutdated,
  interactPluginFiles,
  interactUpluginJson,
  unrealInteractDir,
} from './unreal-interact'

// The contact and guidance math is covered by the Unreal automation tests in
// unreal-interact-plugin/Source/DTHInteract/Private/DTHInteractTests.cpp.
// Neither those nor a compile run in CI: see `.ai/testing.md` → "The Unreal
// contact plugin" for what an edit to the C++ owes.

/**
 * The plugin's C++ and build rules, pinned to the `Version` they ship as.
 *
 * A project keeps the copy it was given, and the drawer offers a new one only
 * when the `Version` differs. So a source change without a bump never reaches
 * a project that already has the plugin. When this test fails:
 *
 * 1. run the ritual in `.ai/testing.md` → "The Unreal contact plugin"
 *    (compile for the local engines, run the `DTHInteract.*` tests),
 * 2. bump `Version` and `VersionName` in the `.uplugin` and add the history
 *    line in `unreal-interact.ts`,
 * 3. replace this entry with the new version and the hash the failure prints.
 */
const PINNED_SOURCES: Record<number, string> = {
  15: '1a99e923cccad65f',
}

function sourcesHash(files: Record<string, string>): string {
  const hash = createHash('sha256')
  for (const path of Object.keys(files).sort()) {
    if (path === UNREAL_INTERACT_UPLUGIN) continue
    hash.update(`${path}\n${files[path]}\n`)
  }
  return hash.digest('hex').slice(0, 16)
}

describe('unreal interact plugin', () => {
  const files = interactPluginFiles()
  const manifest = JSON.parse(interactUpluginJson()) as {
    Version: number
    VersionName: string
    Modules: Array<{ Name: string; Type: string }>
  }

  it('reads its version from the manifest the compile gets', () => {
    expect(UNREAL_INTERACT_VERSION).toBe(manifest.Version)
    expect(UNREAL_INTERACT_VERSION).toBeGreaterThan(0)
    expect(manifest.VersionName).toBe(`2.${manifest.Version}`)
    expect(files[UNREAL_INTERACT_UPLUGIN]).toBe(interactUpluginJson())
    expect(unrealInteractDir('D:/Game/Game.uproject')).toBe(
      'D:/Game/Plugins/DTHCharacterStudioInteract',
    )
  })

  it('pins the sources to the version they ship as', () => {
    expect({ [UNREAL_INTERACT_VERSION]: sourcesHash(files) }).toEqual(PINNED_SOURCES)
  })

  it('ships the runtime as a module a packaged game loads', () => {
    expect(manifest.Modules.map((m) => [m.Name, m.Type])).toEqual([
      ['DTHInteract', 'Runtime'],
      ['DTHInteractEditor', 'UncookedOnly'],
    ])
  })

  it('bundles the build rules and sources of every module', () => {
    for (const { Name } of manifest.Modules) {
      expect(files[`Source/${Name}/${Name}.Build.cs`]).toContain(`class ${Name} : ModuleRules`)
      const code = Object.entries(files)
        .filter(([path]) => path.startsWith(`Source/${Name}/`))
        .map(([, text]) => text)
        .join('\n')
      expect(code).toMatch(new RegExp(`IMPLEMENT_MODULE\\(\\w+, ${Name}\\)`))
    }
  })

  it('only ships files the native build accepts', () => {
    for (const path of Object.keys(files)) {
      if (path === UNREAL_INTERACT_UPLUGIN) continue
      expect(path).toMatch(/^Source\/[\w/.]+\.(h|cpp|cs)$/)
    }
  })

  it('keeps the defaults of the settings and the solver in step', () => {
    const core = files['Source/DTHInteract/Public/DTHInteractCore.h']
    const settings = files['Source/DTHInteract/Public/DTHInteract.h']
    for (const name of ['PairDistance', 'ApproachDistance', 'FullOpenCircumference', 'AnalFullOpenCircumference']) {
      const value = (text: string) => Number(new RegExp(`${name} = ([\\d.]+)`).exec(text)?.[1])
      expect(value(settings)).toBe(value(core))
    }
  })

  it('calls a copy stale for another version, or for another engine build', () => {
    const current = UNREAL_INTERACT_VERSION
    expect(interactOutdated({ version: current, buildId: '47537391' }, '47537391')).toBeNull()
    expect(interactOutdated({ version: current - 1, buildId: '47537391' }, '47537391')).toBe(
      'version',
    )
    // A copy from a NEWER studio is replaced too, like the Runner.
    expect(interactOutdated({ version: current + 1, buildId: '' }, '')).toBe('version')
    expect(interactOutdated({ version: current, buildId: '43139311' }, '47537391')).toBe('engine')
    // Not installed, or no manifest to read: nothing to call stale.
    expect(interactOutdated({ version: 0, buildId: '43139311' }, '47537391')).toBeNull()
    // An id that cannot be read on either side is never a mismatch.
    expect(interactOutdated({ version: current, buildId: '' }, '47537391')).toBeNull()
    expect(interactOutdated({ version: current, buildId: '43139311' }, '')).toBeNull()
    expect(interactOutdated({ version: current, buildId: '43139311' }, null)).toBeNull()
  })
})
