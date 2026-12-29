import { describe, expect, it } from 'vitest'

import {
  contentImportSettings,
  hasDazToHuePipelines,
  setContentImportSettings,
  withDazToHuePipelines,
} from './unreal-importer-pipeline'

// Shortened from UE 5.8's BaseEngine.ini: two stacks that BOTH have a
// PerTranslatorPipelines list, so an insert into the wrong one shows.
const MATERIALS =
  '("Materials", (Pipelines=("/I/M.M"),PerTranslatorPipelines=((Translator="/Script/X.MaterialX",Pipelines=("/I/M.M")))))'
const FBX = '(Translator="/Script/X.Fbx",Pipelines=("/I/F (old).F"))'
const settings = (translators: string) =>
  `(DefaultPipelineStackOverride=((Materials, "Materials")),PipelineStacks=(("Assets", (Pipelines=("/I/A.A")${translators})),${MATERIALS}),DefaultPipelineStack="Assets",bShowImportDialog=True)`
const DEFAULTS = settings(`,PerTranslatorPipelines=(${FBX})`)
// Verbatim from a project mapped by hand in Unreal 5.8's Project Settings.
const DTH =
  '(Translator="/Script/DazToHueImporter.DazToHueTranslator",Pipelines=("/DazToHue/Interchange/DazToHueObjectPipeline.DazToHueObjectPipeline","/DazToHue/Interchange/DazToHueImporterPipeline.DazToHueImporterPipeline"))'
const HEADER = '[/Script/InterchangeEngine.InterchangeProjectSettings]'

describe('the DazToHue import mapping', () => {
  it('appends DazToHue to the Assets stack and changes nothing else', () => {
    const mapped = withDazToHuePipelines(DEFAULTS)
    expect(mapped).toBe(settings(`,PerTranslatorPipelines=(${FBX},${DTH})`))
    expect(hasDazToHuePipelines(DEFAULTS)).toBe(false)
    expect(hasDazToHuePipelines(mapped)).toBe(true)
    expect(withDazToHuePipelines(mapped)).toBe(mapped)
  })

  it('works when the stack has an empty list, or none', () => {
    const wanted = settings(`,PerTranslatorPipelines=(${DTH})`)
    expect(withDazToHuePipelines(settings(',PerTranslatorPipelines=()'))).toBe(wanted)
    expect(withDazToHuePipelines(settings(''))).toBe(wanted)
  })

  it('repairs a half-made mapping instead of adding a second one', () => {
    const half = '(Translator="/Script/DazToHueImporter.DazToHueTranslator",Pipelines=())'
    const broken = settings(`,PerTranslatorPipelines=(${half},${FBX})`)
    expect(hasDazToHuePipelines(broken)).toBe(false)
    expect(withDazToHuePipelines(broken)).toBe(settings(`,PerTranslatorPipelines=(${DTH},${FBX})`))
  })

  it('refuses a value it does not understand', () => {
    expect(() => withDazToHuePipelines('(PipelineStacks=())')).toThrow(/unexpected format/)
  })
})

describe('the ini file around it', () => {
  it('adds the section at the end, keeping the rest and its line endings', () => {
    const ini = '[URL]\r\nPort=7777\r\n\r\n'
    expect(setContentImportSettings(ini, 'V')).toBe(
      `[URL]\r\nPort=7777\r\n\r\n${HEADER}\r\nContentImportSettings=V\r\n`,
    )
  })

  it('replaces the value in place', () => {
    const ini = `${HEADER}\nContentImportSettings=old\nSceneImportSettings=S\n[URL]\nPort=1\n`
    expect(contentImportSettings(ini)).toBe('old')
    expect(setContentImportSettings(ini, 'V')).toBe(ini.replace('=old', '=V'))
  })

  it('uses a section that is there without the value, and only that section', () => {
    const ini = `[Other]\nContentImportSettings=not mine\n${HEADER}\nSceneImportSettings=S\n`
    expect(contentImportSettings(ini)).toBeNull()
    expect(setContentImportSettings(ini, 'V')).toBe(
      `[Other]\nContentImportSettings=not mine\n${HEADER}\nContentImportSettings=V\nSceneImportSettings=S\n`,
    )
  })
})
