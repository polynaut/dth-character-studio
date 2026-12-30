import { describe, expect, it } from 'vitest'

import {
  UNREAL_INTERACT_UPLUGIN,
  UNREAL_INTERACT_VERSION,
  interactPluginFiles,
  interactUpluginJson,
  unrealInteractDir,
} from './unreal-interact'
import { bridgeVersionFrom } from './unreal-jobs'

// The contact and guidance math is covered by the Unreal automation tests in
// unreal-interact-plugin/Source/DTHInteract/Private/DTHInteractTests.cpp.

describe('unreal interact plugin', () => {
  const files = interactPluginFiles()
  const manifest = JSON.parse(interactUpluginJson()) as {
    Modules: Array<{ Name: string; Type: string }>
  }

  it('writes the version the drawer compares', () => {
    expect(bridgeVersionFrom(interactUpluginJson())).toBe(UNREAL_INTERACT_VERSION)
    expect(unrealInteractDir('D:/Game/Game.uproject')).toBe(
      'D:/Game/Plugins/DTHCharacterStudioInteract',
    )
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
    for (const name of ['PairDistance', 'ApproachDistance', 'FullOpenDiameter']) {
      const value = (text: string) => Number(new RegExp(`${name} = ([\\d.]+)`).exec(text)?.[1])
      expect(value(settings)).toBe(value(core))
    }
  })
})
