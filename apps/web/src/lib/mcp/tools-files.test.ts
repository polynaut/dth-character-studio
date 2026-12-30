import { beforeEach, describe, expect, it, vi } from 'vitest'
import { characterSchema } from '@dth/rom'

import type { Character } from '@dth/rom'
import type { ToolContext } from './tools.ts'

// The tools that link files and work on Houdini projects (tools-scenes.ts,
// tools-houdini.ts), against a FAKE api layer like tools.test.ts. The rules
// they share with the app (scene checks, link patches, transfer gates) run for
// real.

const api = vi.hoisted(() => ({
  SECTIONS_BY_KIND: {
    material: ['materials', 'uvChannels', 'bakers'],
    skeleton: ['general', 'skeleton', 'skinWeights'],
    occlusion: ['visualise', 'culling'],
    groomOcclusion: ['visualise', 'options', 'skin', 'occlusionMask', 'textureStamp'],
  },
  fetchProject: vi.fn(),
  fetchCharacter: vi.fn(),
  fetchCharactersWithProblems: vi.fn(),
  getCharacterPath: vi.fn(),
  fileExists: vi.fn(),
  sceneWearables: vi.fn(),
  copyDazScene: vi.fn(),
  relinkScene: vi.fn(),
  saveCharacter: vi.fn(),
  generateCharacterFiles: vi.fn(),
  copyHoudiniProject: vi.fn(),
  renameHoudiniProject: vi.fn(),
  removeGeneratedHoudiniProject: vi.fn(),
  scanHoudiniMaterials: vi.fn(),
  transferHoudiniMaterials: vi.fn(),
  restoreHoudiniBackup: vi.fn(),
  discardHoudiniBackups: vi.fn(),
  noteHoudiniRefreshUndone: vi.fn(),
}))
vi.mock('#/lib/rom/api.ts', () => api)
const runs = vi.hoisted(() => ({ liveExportRun: vi.fn() }))
vi.mock('#/lib/rom/export-run/controller.ts', () => ({
  exportRunController: vi.fn(),
  exportRunOutcomes: vi.fn(),
  liveExportRun: runs.liveExportRun,
}))
vi.mock('#/lib/rom/export-run/start.ts', () => ({}))

const { callTool } = await import('./tools.ts')
const { isBackupOf } = await import('./tools-houdini.ts')
const { registerOpenEditor } = await import('./open-editor.ts')

const PROJECT = 'D:/Work/Lara'
const FOLDER = `${PROJECT}/Lara`
const PRIMARY = `${FOLDER}/daz3d/primary/Lara.duf`
const HIP = `${FOLDER}/houdini/Lara.hiplc`
const scoped = { project: PROJECT, character: 'lara-1' }

/** The character on disk — saves land here, like the real thing. */
let stored: Character

function character(overrides: Partial<Character> = {}): Character {
  return characterSchema.parse({
    id: 'lara-1',
    name: 'Lara',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    scenePath: PRIMARY,
    ...overrides,
  })
}

const invalidate = vi.fn()
async function call(name: string, args: Record<string, unknown>) {
  const context: ToolContext = {
    invalidate,
    navigate: vi.fn(async () => {}),
    activeProjectDir: vi.fn(async () => PROJECT),
  }
  const result = await callTool(name, { ...scoped, ...args }, context)
  const text = result.content[0].text
  return { isError: result.isError === true, text, json: result.isError ? null : JSON.parse(text) }
}

const GP = { id: 'GoldenPalace_G9', label: 'Golden Palace', conformTarget: '#Genesis9' }
const sceneRead = (overrides: Record<string, unknown> = {}) => ({
  items: [],
  figure: null,
  figures: [{ id: 'Genesis9', label: 'Genesis 9' }],
  animationFrames: 0,
  error: '',
  ...overrides,
})

/** Which files exist; every other path does not. */
let onDisk: Set<string>

beforeEach(() => {
  vi.resetAllMocks()
  stored = character()
  onDisk = new Set([PRIMARY, HIP])
  runs.liveExportRun.mockReturnValue(null)
  api.fetchCharacter.mockImplementation(async () => stored)
  api.fetchCharactersWithProblems.mockImplementation(async () => ({ characters: [stored], problems: [] }))
  api.fetchProject.mockResolvedValue({ id: PROJECT, name: 'Lara', dazSubdir: 'daz3d', houdiniSubdir: 'houdini' })
  api.getCharacterPath.mockResolvedValue({ folderAbs: FOLDER })
  api.fileExists.mockImplementation(async ({ data }: { data: { path: string } }) => onDisk.has(data.path))
  api.sceneWearables.mockResolvedValue(sceneRead())
  const save = async ({ data }: { data: { character: Character } }) => (stored = data.character)
  api.saveCharacter.mockImplementation(save)
  api.relinkScene.mockImplementation(save)
  api.copyDazScene.mockImplementation(
    async ({ data }: { data: { scenePath: string; subfolder: string } }) =>
      `${FOLDER}/${data.subfolder}/${data.scenePath.split('/').pop()}`,
  )
  api.generateCharacterFiles.mockResolvedValue({ outDir: '', scriptsDir: '', scriptsError: null, files: [] })
})

function dirtyEditor() {
  return registerOpenEditor({
    projectId: PROJECT,
    characterId: 'lara-1',
    isBusy: () => true,
    adopt: vi.fn(),
  })
}

describe('link_scene', () => {
  const OUTFIT = 'E:/Daz/Lara_G9_Beach.duf'
  beforeEach(() => void onDisk.add(OUTFIT))

  it('adds an outfit: copied into a folder of its own, saved and generated', async () => {
    const { json } = await call('link_scene', { scenePath: OUTFIT })
    expect(api.copyDazScene).toHaveBeenCalledWith({
      data: { projectId: PROJECT, characterId: 'lara-1', scenePath: OUTFIT, subfolder: 'daz3d/Beach' },
    })
    const copy = `${FOLDER}/daz3d/Beach/Lara_G9_Beach.duf`
    expect(stored).toMatchObject({ scenePath: PRIMARY, extraScenes: [copy] })
    expect(json).toMatchObject({ linkedAs: 'extra', scenePath: copy, copiedFrom: OUTFIT })
    expect(api.generateCharacterFiles).toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalled()
  })

  it('completes a scene-less character from its first scene', async () => {
    stored = character({ scenePath: '' })
    api.sceneWearables.mockResolvedValue(sceneRead({ items: [GP] }))
    const { json } = await call('link_scene', { scenePath: OUTFIT })
    const copy = `${FOLDER}/daz3d/primary/Lara_G9_Beach.duf`
    expect(stored.scenePath).toBe(copy)
    expect(stored.sections.GEN.enabled).toBe(true)
    expect(json.linkedAs).toBe('first-primary')
    // The path that also derives the avatar.
    expect(api.relinkScene).toHaveBeenCalled()
  })

  it('links in place when told to, and always inside the character folder', async () => {
    await call('link_scene', { scenePath: OUTFIT, copyIntoCharacter: false })
    expect(stored.extraScenes).toEqual([OUTFIT])
    const inside = `${FOLDER}/daz3d/Evening/Lara_Evening.duf`
    onDisk.add(inside)
    await call('link_scene', { scenePath: inside })
    expect(stored.extraScenes).toEqual([OUTFIT, inside])
    expect(api.copyDazScene).not.toHaveBeenCalled()
  })

  it('refuses a scene that does not fit, naming the check — force links it', async () => {
    api.sceneWearables.mockImplementation(async ({ data }: { data: { scenePath: string } }) =>
      data.scenePath === PRIMARY ? sceneRead({ items: [GP] }) : sceneRead(),
    )
    const refused = await call('link_scene', { scenePath: OUTFIT })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('Golden Palace')
    expect(api.copyDazScene).not.toHaveBeenCalled()
    expect((await call('link_scene', { scenePath: OUTFIT, force: true })).isError).toBe(false)
    expect(stored.extraScenes).toHaveLength(1)
  })

  it('never links a scene twice, not even with force', async () => {
    api.fetchCharactersWithProblems.mockResolvedValue({
      characters: [stored, character({ id: 'kira-1', name: 'Kira', scenePath: OUTFIT })],
      problems: [],
    })
    const result = await call('link_scene', { scenePath: OUTFIT, force: true })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Kira')
    expect(api.saveCharacter).not.toHaveBeenCalled()
  })

  it('replaces the primary only when confirmed, and keeps the old file', async () => {
    const args = { scenePath: OUTFIT, as: 'primary', copyIntoCharacter: false }
    const refused = await call('link_scene', args)
    expect(refused.text).toContain('confirmReplacePrimary')
    expect(stored.scenePath).toBe(PRIMARY)
    const { json } = await call('link_scene', { ...args, confirmReplacePrimary: true })
    expect(stored.scenePath).toBe(OUTFIT)
    expect(json).toMatchObject({ linkedAs: 'replaced-primary', oldPrimaryKeptAt: PRIMARY })
  })

  it('does not replace the primary under extra scenes', async () => {
    stored = character({ extraScenes: [`${FOLDER}/daz3d/A/A.duf`] })
    const result = await call('link_scene', {
      scenePath: OUTFIT,
      as: 'primary',
      confirmReplacePrimary: true,
    })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('only scene')
  })

  it('asks what a scene is while the primary cannot be reached', async () => {
    onDisk.delete(PRIMARY)
    const refused = await call('link_scene', { scenePath: OUTFIT })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('not reachable')
    const { json } = await call('link_scene', { scenePath: OUTFIT, as: 'primary' })
    expect(json.linkedAs).toBe('repointed-primary')
  })

  it('says where the copy is when the save fails after it', async () => {
    api.saveCharacter.mockRejectedValue(new Error('disk full'))
    const result = await call('link_scene', { scenePath: OUTFIT })
    expect(result.isError).toBe(true)
    expect(result.text).toContain(`${FOLDER}/daz3d/Beach/Lara_G9_Beach.duf`)
    expect(result.text).toContain('disk full')
  })

  it('builds on a Save the app made during the copy', async () => {
    api.copyDazScene.mockImplementation(async () => {
      stored = character({ flexionStrength: 0.25 })
      return `${FOLDER}/daz3d/Beach/Lara_G9_Beach.duf`
    })
    await call('link_scene', { scenePath: OUTFIT })
    expect(stored.flexionStrength).toBe(0.25)
    expect(stored.extraScenes).toHaveLength(1)
  })

  it('refuses under unsaved edits, before anything is copied', async () => {
    const unregister = dirtyEditor()
    const result = await call('link_scene', { scenePath: OUTFIT })
    unregister()
    expect(result.text).toContain('unsaved changes')
    expect(api.copyDazScene).not.toHaveBeenCalled()
  })
})

describe('linking Houdini projects', () => {
  const ELSEWHERE = 'E:/Houdini/Raider.hip'
  beforeEach(() => {
    stored = character({ houdiniProjects: [HIP] })
    onDisk.add(ELSEWHERE)
  })

  it('links in place by default, and the copy when asked', async () => {
    await call('link_houdini_project', { hipPath: ELSEWHERE })
    expect(stored.houdiniProjects).toEqual([HIP, ELSEWHERE])
    expect(api.copyHoudiniProject).not.toHaveBeenCalled()

    stored = character({ houdiniProjects: [HIP] })
    const copy = `${FOLDER}/houdini/Raider.hip`
    api.copyHoudiniProject.mockResolvedValue(copy)
    const { json } = await call('link_houdini_project', { hipPath: ELSEWHERE, copyIntoCharacter: true })
    // The original is never deleted from here.
    expect(api.copyHoudiniProject).toHaveBeenCalledWith({
      data: { projectId: PROJECT, id: 'lara-1', hipPath: ELSEWHERE },
    })
    expect(stored.houdiniProjects).toEqual([HIP, copy])
    expect(json).toMatchObject({ hipPath: copy, copiedFrom: ELSEWHERE })
  })

  it.each([
    ['one that is linked already', HIP.toUpperCase().replace('.HIPLC', '.hiplc')],
    ['a file that is not there', 'E:/gone.hip'],
    ['something that is no Houdini project', PRIMARY],
  ])('refuses %s', async (_, hipPath) => {
    onDisk.add(HIP.toUpperCase().replace('.HIPLC', '.hiplc'))
    const result = await call('link_houdini_project', { hipPath })
    expect(result.isError).toBe(true)
    expect(api.saveCharacter).not.toHaveBeenCalled()
  })

  it('renames in place in the list, also when only the case changes', async () => {
    stored = character({ houdiniProjects: [HIP, ELSEWHERE] })
    const renamed = `${FOLDER}/houdini/LARA.hiplc`
    api.renameHoudiniProject.mockResolvedValue(renamed)
    const { json } = await call('rename_houdini_project', { hipPath: HIP, newName: 'LARA' })
    expect(stored.houdiniProjects).toEqual([renamed, ELSEWHERE])
    expect(json).toMatchObject({ renamed: true, was: HIP })
  })

  it('does not rename a project outside the character folder', async () => {
    stored = character({ houdiniProjects: [ELSEWHERE] })
    const result = await call('rename_houdini_project', { hipPath: ELSEWHERE, newName: 'Lara' })
    expect(result.isError).toBe(true)
    expect(api.renameHoudiniProject).not.toHaveBeenCalled()
  })

  it('unlinks without touching the file', async () => {
    const { json } = await call('unlink_houdini_project', { hipPath: HIP })
    expect(stored.houdiniProjects).toEqual([])
    expect(json.fileDeleted).toBe(false)
    expect(api.removeGeneratedHoudiniProject).not.toHaveBeenCalled()
  })

  it('deletes only on request, only its own files, and only once unlinked', async () => {
    stored = character({ houdiniProjects: [HIP, ELSEWHERE] })
    const foreign = await call('unlink_houdini_project', { hipPath: ELSEWHERE, deleteFile: true })
    expect(foreign.isError).toBe(true)
    expect(stored.houdiniProjects).toEqual([HIP, ELSEWHERE])

    api.removeGeneratedHoudiniProject.mockImplementation(async () => {
      expect(stored.houdiniProjects).toEqual([ELSEWHERE])
    })
    const { json } = await call('unlink_houdini_project', { hipPath: HIP, deleteFile: true })
    expect(json.fileDeleted).toBe(true)
  })

  it.each([
    ['rename_houdini_project', { newName: 'X' }],
    ['unlink_houdini_project', {}],
  ])('%s refuses during an export run', async (name, extra) => {
    runs.liveExportRun.mockReturnValue({})
    const result = await call(name, { hipPath: HIP, ...extra })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Export run is live')
  })
})

describe('Houdini setups', () => {
  const TEMPLATE = 'E:/Houdini/Template.hip'
  const slot = (name: string, surfaces: Array<string>, channelUvs: Array<string> = []) => ({
    name,
    displayName: `MI_${name}`,
    surfaces: surfaces.map((s) => `@fbx_material_name=${s}`),
    bakers: 2,
    layers: 4,
    channelUvs,
  })
  const node = (path: string, slots: Array<unknown>, overrides: Record<string, unknown> = {}) => ({
    path,
    name: path.split('/').pop(),
    nodeType: 'material',
    networkBox: '',
    materials: slots.length,
    uvChannels: 1,
    bakers: 2,
    layers: 4,
    bakerNames: [],
    materialNames: [],
    slots,
    sectionCounts: [],
    ...overrides,
  })
  const SOURCE = '/obj/DazToHue/DazToHueMaterial'
  let nodes: Record<string, Array<unknown>>

  beforeEach(() => {
    stored = character({ houdiniProjects: [HIP] })
    onDisk.add(TEMPLATE)
    nodes = {
      [TEMPLATE]: [node(SOURCE, [slot('Skin', ['Body', 'Head'], ['uv_geoshell']), slot('Dress', ['Dress'])])],
      [HIP]: [node(SOURCE, [slot('Body', ['Body']), slot('Head', ['Head'])])],
    }
    api.scanHoudiniMaterials.mockImplementation(async ({ data }: { data: { hipPaths: Array<string> } }) =>
      data.hipPaths.map((hipPath) => ({ hipPath, ok: true, error: '', nodes: nodes[hipPath] })),
    )
    api.transferHoudiniMaterials.mockImplementation(async ({ data }) => ({
      targets: data.targets.map((t: object) => ({ ...t, ok: true })),
      rewrittenPaths: 0,
      foreignPaths: [],
    }))
  })
  const transfer = (args: Record<string, unknown> = {}) =>
    call('transfer_houdini_setup', {
      kind: 'material',
      source: { hipPath: TEMPLATE },
      targets: [{ hipPath: HIP }],
      ...args,
    })

  it('lists the nodes, reading linked projects through the character’s own store', async () => {
    const { json } = await call('get_houdini_nodes', { hipPaths: [HIP, TEMPLATE] })
    expect(api.scanHoudiniMaterials.mock.calls.map(([arg]) => arg.data)).toEqual([
      { hipPaths: [HIP], projectId: PROJECT, characterId: 'lara-1' },
      { hipPaths: [TEMPLATE] },
    ])
    expect(json.projects[1].nodes[0].materials[0]).toEqual({
      name: 'Skin',
      surfaces: ['Body', 'Head'],
      bakers: 2,
      layers: 4,
      needsUvChannels: ['uv_geoshell'],
    })
  })

  it('is a dry run of everything unless told otherwise', async () => {
    const { json } = await transfer()
    expect(api.transferHoudiniMaterials).toHaveBeenCalledWith({
      data: {
        nodeType: 'material',
        source: { hipPath: TEMPLATE, nodePath: SOURCE },
        targets: [{ hipPath: HIP, nodePath: SOURCE }],
        sections: ['materials', 'uvChannels', 'bakers'],
        materials: [],
        replace: false,
        useLibVar: true,
        dryRun: true,
      },
    })
    expect(json).toMatchObject({ dryRun: true, ok: true })
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('takes a material by either of its names', async () => {
    await transfer({ materials: ['MI_Skin'], dryRun: false })
    expect(api.transferHoudiniMaterials.mock.calls[0][0].data).toMatchObject({
      materials: ['Skin'],
      dryRun: false,
    })
    expect(invalidate).toHaveBeenCalled()
  })

  it('refuses bakers without the UV channels they read — only for the picked ones', async () => {
    const sections = ['materials', 'bakers']
    const starved = await transfer({ sections, materials: ['Skin'] })
    expect(starved.isError).toBe(true)
    expect(starved.text).toContain('uv_geoshell')
    nodes[HIP] = [node(SOURCE, [slot('Dress', ['Dress'])])]
    expect((await transfer({ sections, materials: ['Dress'] })).isError).toBe(false)
  })

  it('refuses a target of another figure', async () => {
    nodes[HIP] = [node(SOURCE, [slot('Torso', ['Torso'])])]
    const result = await transfer()
    expect(result.isError).toBe(true)
    expect(result.text).toContain('a different figure')
    expect(api.transferHoudiniMaterials).not.toHaveBeenCalled()
  })

  it('asks which node when there are several', async () => {
    nodes[HIP] = [node('/obj/a', [], { networkBox: 'Naked' }), node('/obj/b', [])]
    const result = await transfer()
    expect(result.isError).toBe(true)
    expect(result.text).toContain('/obj/a (Naked), /obj/b')
  })

  it('replaces the whole folder for the other kinds', async () => {
    nodes[TEMPLATE] = [node('/obj/occ', [], { nodeType: 'occlusion' })]
    nodes[HIP] = [node('/obj/occ', [], { nodeType: 'occlusion' })]
    await transfer({ kind: 'occlusion' })
    expect(api.transferHoudiniMaterials.mock.calls[0][0].data).toMatchObject({
      sections: ['visualise', 'culling'],
      replace: true,
      useLibVar: false,
    })
    expect((await transfer({ kind: 'occlusion', sections: ['bakers'] })).isError).toBe(true)
  })

  it('writes only into linked projects, and never during an export run', async () => {
    expect((await transfer({ targets: [{ hipPath: TEMPLATE }] })).text).toContain('not linked')
    runs.liveExportRun.mockReturnValue({})
    expect((await transfer({ dryRun: false })).text).toContain('Export run is live')
    expect((await transfer()).isError).toBe(false)
  })
})

describe('Houdini backups', () => {
  const ROLLING = `${FOLDER}/houdini/backup/Lara_dthbak.hiplc`
  const REFRESH = `${FOLDER}/houdini/backup/Lara_dthbak_refresh_20261230-101500-000001.hiplc`
  beforeEach(() => {
    stored = character({ houdiniProjects: [HIP] })
  })

  it('knows its own backups from every other file', () => {
    expect(isBackupOf(HIP, ROLLING.replaceAll('/', '\\'))).toBe(true)
    expect(isBackupOf(HIP, REFRESH)).toBe(true)
    for (const other of [
      HIP,
      `${FOLDER}/houdini/backup/Lara_bak1.hiplc`,
      `${FOLDER}/houdini/backup/Lara_two_dthbak.hiplc`,
      `${FOLDER}/houdini/backup/Lara_dthbak_2_dthbak.hiplc`,
      `${FOLDER}/houdini/backup/Lara_dthbak.hip`,
      'E:/Houdini/backup/Lara_dthbak.hiplc',
    ]) {
      expect(isBackupOf(HIP, other), other).toBe(false)
    }
  })

  it('restores only when confirmed; undoing a refresh makes it due again', async () => {
    expect((await call('restore_houdini_backup', { hipPath: HIP, backupPath: ROLLING })).isError).toBe(true)
    expect(api.restoreHoudiniBackup).not.toHaveBeenCalled()
    await call('restore_houdini_backup', { hipPath: HIP, backupPath: ROLLING, confirm: true })
    expect(api.restoreHoudiniBackup).toHaveBeenCalledWith({ data: { hipPath: HIP, backupPath: ROLLING } })
    expect(api.noteHoudiniRefreshUndone).not.toHaveBeenCalled()
    await call('restore_houdini_backup', { hipPath: HIP, backupPath: REFRESH, confirm: true })
    expect(api.noteHoudiniRefreshUndone).toHaveBeenCalledWith(HIP)
  })

  it.each([REFRESH, 'E:/Houdini/backup/Lara_dthbak.hiplc'])('never discards %s', async (path) => {
    const refused = await call('discard_houdini_backups', { backupPaths: [path], confirm: true })
    expect(refused.isError).toBe(true)
    expect(api.discardHoudiniBackups).not.toHaveBeenCalled()
  })

  it('discards rolling backups only when confirmed', async () => {
    api.discardHoudiniBackups.mockResolvedValue(1)
    expect((await call('discard_houdini_backups', { backupPaths: [ROLLING] })).isError).toBe(true)
    expect(api.discardHoudiniBackups).not.toHaveBeenCalled()
    const { json } = await call('discard_houdini_backups', { backupPaths: [ROLLING], confirm: true })
    expect(json).toEqual({ removed: 1 })
  })
})
