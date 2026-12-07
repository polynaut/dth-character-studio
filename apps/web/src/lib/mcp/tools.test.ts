import { beforeEach, describe, expect, it, vi } from 'vitest'
import { characterSchema, newId } from '@dth/rom'

import type { Character } from '@dth/rom'
import type { ToolContext } from './tools.ts'

// The tool table against a FAKE api layer: what these tests pin is the table's
// own behaviour — argument handling, the write guards, what reaches the api and
// what comes back to the model — not the api functions it wraps.

const api = vi.hoisted(() => ({
  fetchAppVersion: vi.fn(),
  fetchSettings: vi.fn(),
  fetchRecents: vi.fn(),
  fetchProject: vi.fn(),
  fetchCharacter: vi.fn(),
  fetchCharactersWithProblems: vi.fn(),
  fetchExecuteScenes: vi.fn(),
  fetchExporterJobFiles: vi.fn(),
  fetchRomRunLog: vi.fn(),
  createCharacter: vi.fn(),
  saveCharacter: vi.fn(),
  generateCharacterFiles: vi.fn(),
  resolvePresetFrames: vi.fn(),
  openProject: vi.fn(),
  fetchCharacterRenameImpact: vi.fn(),
  applyCharacterRenameCleanup: vi.fn(),
  deleteCharacter: vi.fn(),
  saveProjectSettings: vi.fn(),
  renameProject: vi.fn(),
  fetchExportRunnerGate: vi.fn(),
}))
vi.mock('#/lib/rom/api.ts', () => api)
// The run controller and the start logic have suites of their own
// (lib/rom/export-run); here they are stand-ins, so these tests pin what the
// TOOLS add: the gates, the argument handling, what a caller reads back.
const runs = vi.hoisted(() => ({
  exportRunController: vi.fn(),
  exportRunOutcomes: vi.fn(),
  liveExportRun: vi.fn(),
  isUnrealOnlyRun: vi.fn(),
  launchExportRun: vi.fn(),
  planExportRun: vi.fn(),
}))
vi.mock('#/lib/rom/export-run/controller.ts', () => ({
  exportRunController: runs.exportRunController,
  exportRunOutcomes: runs.exportRunOutcomes,
  liveExportRun: runs.liveExportRun,
}))
vi.mock('#/lib/rom/export-run/start.ts', () => ({
  isUnrealOnlyRun: runs.isUnrealOnlyRun,
  launchExportRun: runs.launchExportRun,
  planExportRun: runs.planExportRun,
}))

const { callTool, listTools, mergePatch, UnknownToolError } = await import('./tools.ts')
const { markExportRun, registerOpenEditor } = await import('./open-editor.ts')

const PROJECT = 'D:/Work/Lara'

function character(overrides: Partial<Character> = {}): Character {
  return characterSchema.parse({
    id: 'lara-1',
    name: 'Lara',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  })
}

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    invalidate: vi.fn(),
    navigate: vi.fn(async () => {}),
    activeProjectDir: vi.fn(async () => PROJECT),
    ...overrides,
  }
}

/** A tool result's text, parsed back — what the model would read. */
async function call(name: string, args: unknown, ctx: ToolContext = context()) {
  const result = await callTool(name, args, ctx)
  const text = result.content[0].text
  return { isError: result.isError === true, text, json: result.isError ? null : JSON.parse(text) }
}

beforeEach(() => {
  vi.resetAllMocks()
  runs.liveExportRun.mockReturnValue(null)
  runs.exportRunOutcomes.mockReturnValue([])
  api.generateCharacterFiles.mockResolvedValue({
    outDir: `${PROJECT}/.dcsmeta/characters/Lara`,
    scriptsDir: 'L:/Scripts/DTH-Character-Studio/Lara/Lara',
    scriptsError: null,
    files: [{ fileName: 'Lara_pose_asset.csv', target: 'houdini', content: 'a,b\n1,2\n' }],
  })
})

describe('listTools', () => {
  it('describes every tool with a JSON-Schema object input', () => {
    const { tools } = listTools()
    expect(tools.map((t) => t.name)).toEqual([
      'studio_info',
      'list_characters',
      'get_character',
      'get_rom_frames',
      'get_export_status',
      'create_character',
      'update_character',
      'rename_character',
      'delete_character',
      'update_project_settings',
      'rename_project',
      'generate_character_files',
      'start_export',
      'stop_export',
      'open_project',
      'show_character',
    ])
    for (const t of tools) {
      expect(t.description.length, t.name).toBeGreaterThan(40)
      expect(t.inputSchema, t.name).toMatchObject({ type: 'object' })
    }
  })

  it('leaves a defaulted argument optional for the caller', () => {
    const generate = listTools().tools.find((t) => t.name === 'generate_character_files')
    expect(generate?.inputSchema).toMatchObject({ required: ['project', 'character'] })
  })

  it('marks the read tools read-only and the write tool destructive', () => {
    const byName = Object.fromEntries(listTools().tools.map((t) => [t.name, t.annotations]))
    expect(byName.get_character.readOnlyHint).toBe(true)
    expect(byName.get_export_status.readOnlyHint).toBe(true)
    expect(byName.update_character.readOnlyHint).toBeUndefined()
    expect(byName.update_character.destructiveHint).toBe(true)
  })
})

describe('callTool', () => {
  it('throws for an unknown tool — a protocol error, not a tool failure', async () => {
    await expect(callTool('nope', {}, context())).rejects.toBeInstanceOf(UnknownToolError)
  })

  it('answers bad arguments as an isError result naming the field', async () => {
    const result = await call('get_character', { project: PROJECT })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('character')
    expect(api.fetchCharacter).not.toHaveBeenCalled()
  })

  it('hands an api failure back as the tool result, message intact', async () => {
    api.fetchCharacter.mockRejectedValue(new Error('The project folder is unreachable'))
    const result = await call('get_character', { project: PROJECT, character: 'lara-1' })
    expect(result).toMatchObject({ isError: true, text: 'The project folder is unreachable' })
  })
})

describe('studio_info', () => {
  it('never returns the access token', async () => {
    api.fetchAppVersion.mockResolvedValue('1.2.3')
    api.fetchRecents.mockResolvedValue([
      { name: 'Lara', path: `${PROJECT}/Lara.dcsp`, lastOpenedAt: '2026-01-02' },
    ])
    api.fetchSettings.mockResolvedValue({
      dazLibraryFolder: 'L:/My DAZ 3D Library',
      mcpEnabled: true,
      mcpPort: 4337,
      mcpToken: 'super-secret-token',
    })
    const result = await call('studio_info', {})
    expect(result.text).not.toContain('super-secret-token')
    expect(result.json).toMatchObject({
      version: '1.2.3',
      windowProject: PROJECT,
      recentProjects: [{ name: 'Lara', project: PROJECT, dcspFile: `${PROJECT}/Lara.dcsp` }],
      settings: { dazLibraryFolder: 'L:/My DAZ 3D Library' },
    })
  })
})

describe('character references', () => {
  it('accepts the .dcsp path for the project and a name for the character', async () => {
    const lara = character()
    api.fetchCharacter.mockResolvedValue(null)
    api.fetchCharactersWithProblems.mockResolvedValue({ characters: [lara], problems: [] })
    const result = await call('get_character', {
      project: `${PROJECT}/Lara.dcsp`,
      character: 'LARA',
    })
    expect(result.json.id).toBe('lara-1')
    expect(api.fetchCharactersWithProblems).toHaveBeenCalledWith({ data: { projectId: PROJECT } })
  })

  it('hands the api the app spelling of a backslash project path', async () => {
    // A second spelling of one folder is a second project to the route params
    // and the caches keyed on them (measured: show_character navigated to a
    // backslash URL beside the app's forward-slash one).
    api.fetchCharacter.mockResolvedValue(character())
    const ctx = context()
    await call('show_character', { project: String.raw`D:\Work\Lara`, character: 'lara-1' }, ctx)
    expect(ctx.navigate).toHaveBeenCalledWith({ projectId: PROJECT, characterId: 'lara-1' })
  })

  it('says so when a scene-less character generated nothing', async () => {
    api.fetchCharacter.mockResolvedValue(character())
    api.generateCharacterFiles.mockResolvedValue({
      outDir: PROJECT,
      scriptsDir: null,
      scriptsError: null,
      files: [],
    })
    const result = await call('generate_character_files', { project: PROJECT, character: 'lara-1' })
    expect(result.json.note).toMatch(/no Daz scene linked/)
  })

  it('refuses an ambiguous name and lists the ids', async () => {
    api.fetchCharacter.mockResolvedValue(null)
    api.fetchCharactersWithProblems.mockResolvedValue({
      characters: [character({ id: 'a' }), character({ id: 'b' })],
      problems: [],
    })
    const result = await call('get_character', { project: PROJECT, character: 'Lara' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('a, b')
  })
})

describe('get_rom_frames', () => {
  it('places custom poses after the measured preset blocks', async () => {
    const lara = characterSchema.parse({
      id: 'lara-1',
      name: 'Lara',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      sections: {
        MISC: {
          enabled: true,
          mode: 'custom',
          groups: [
            {
              id: newId(),
              label: 'extras',
              poses: ['one', 'two'].map((name) => ({ id: newId(), name, morphs: [] })),
            },
          ],
        },
      },
    })
    api.fetchCharacter.mockResolvedValue(lara)
    api.resolvePresetFrames.mockResolvedValue({ base: 100, gp: 0, dk: 0, phys: 0 })
    const { json } = await call('get_rom_frames', { project: PROJECT, character: 'lara-1' })
    const custom = json.customPoses.filter((p: { section: string }) => p.section === 'MISC')
    expect(custom.map((p: { name: string }) => p.name)).toEqual(['one', 'two'])
    // Consecutive, and never inside a preset block.
    expect(custom[1].frame).toBe(custom[0].frame + 1)
    const presetEnd = Math.max(
      -1,
      ...json.segments
        .filter((s: { kind: string }) => s.kind !== 'custom')
        .map((s: { end: number }) => s.end),
    )
    expect(custom[0].frame).toBeGreaterThan(presetEnd)
    expect(json.totalFrames).toBeGreaterThan(custom[1].frame)
  })

  it('refuses a scene that is not linked', async () => {
    api.fetchCharacter.mockResolvedValue(character())
    const result = await call('get_rom_frames', {
      project: PROJECT,
      character: 'lara-1',
      scene: 'D:/elsewhere/other.duf',
    })
    expect(result.isError).toBe(true)
    expect(api.resolvePresetFrames).not.toHaveBeenCalled()
  })
})

describe('get_export_status', () => {
  it('reads the stored run log without ingesting the Daz-written file', async () => {
    api.fetchCharacter.mockResolvedValue(character())
    api.fetchExecuteScenes.mockResolvedValue([])
    api.fetchExporterJobFiles.mockResolvedValue([])
    api.fetchRomRunLog.mockResolvedValue(null)
    await call('get_export_status', { project: PROJECT, character: 'lara-1' })
    expect(api.fetchRomRunLog).toHaveBeenCalledWith({
      data: { projectId: PROJECT, id: 'lara-1', ingest: false },
    })
  })
})

describe('update_character', () => {
  const args = (patch: Record<string, unknown>) => ({ project: PROJECT, character: 'lara-1', patch })

  beforeEach(() => {
    api.fetchCharacter.mockResolvedValue(character())
    api.saveCharacter.mockImplementation(async ({ data }) => data.character)
  })

  it('saves the patched definition, regenerates, and refreshes the window', async () => {
    const ctx = context()
    const result = await call('update_character', args({ flexionStrength: 0.5 }), ctx)
    expect(result.isError).toBe(false)
    const saved = api.saveCharacter.mock.calls[0][0].data
    expect(saved.projectId).toBe(PROJECT)
    expect(saved.character.flexionStrength).toBe(0.5)
    expect(saved.character.name).toBe('Lara')
    expect(api.generateCharacterFiles).toHaveBeenCalledWith({
      data: { projectId: PROJECT, id: 'lara-1' },
    })
    expect(ctx.invalidate).toHaveBeenCalled()
    expect(result.json.generation.files).toEqual([
      { fileName: 'Lara_pose_asset.csv', target: 'houdini', bytes: 8 },
    ])
  })

  it.each([{ name: 'Croft' }, { id: 'other' }])(
    'refuses %o before touching disk (no rename, no re-key)',
    async (patch) => {
      const result = await call('update_character', args(patch))
      expect(result.isError).toBe(true)
      expect(api.saveCharacter).not.toHaveBeenCalled()
    },
  )

  it('refuses a definition the schema rejects', async () => {
    const result = await call('update_character', args({ gender: 'robot' }))
    expect(result.isError).toBe(true)
    expect(result.text).toContain('gender')
    expect(api.saveCharacter).not.toHaveBeenCalled()
  })

  it('refuses while the open editor has unsaved edits, and never adopts', async () => {
    const adopt = vi.fn()
    const unregister = registerOpenEditor({
      projectId: 'd:\\work\\lara',
      characterId: 'lara-1',
      isBusy: () => true,
      adopt,
    })
    const result = await call('update_character', args({ flexionStrength: 0.5 }))
    unregister()
    expect(result.isError).toBe(true)
    expect(result.text).toContain('unsaved changes')
    expect(api.saveCharacter).not.toHaveBeenCalled()
    expect(adopt).not.toHaveBeenCalled()
  })

  it('hands the saved definition to an idle open editor', async () => {
    const adopt = vi.fn()
    const unregister = registerOpenEditor({
      projectId: PROJECT,
      characterId: 'lara-1',
      isBusy: () => false,
      adopt,
    })
    await call('update_character', args({ flexionStrength: 0.5 }))
    unregister()
    expect(adopt).toHaveBeenCalledWith(expect.objectContaining({ flexionStrength: 0.5 }))
  })

  it('reports a failed generate without claiming the save failed', async () => {
    api.generateCharacterFiles.mockRejectedValue(new Error('Daz library is offline'))
    const result = await call('update_character', args({ flexionStrength: 0.5 }))
    expect(result.isError).toBe(false)
    expect(result.json).toMatchObject({
      saved: true,
      generation: { error: 'Daz library is offline' },
    })
  })
})

const PROJECT_INFO = {
  path: PROJECT,
  name: 'Lara',
  dazSubdir: 'daz3d',
  houdiniSubdir: 'houdini',
  exportSubdir: 'export',
  createHoudiniSubdir: true,
  assetsEnabled: false,
  dazProductsEnabled: false,
  charactersSubdir: '',
  houdiniPathStyle: 'hip',
}

const NO_IMPACT = {
  folderAbs: `${PROJECT}/Lara`,
  targets: [],
  wipes: false,
  houdiniProjects: [],
  houdiniBlocked: '',
}

describe('create_character', () => {
  it("creates the character in a folder of its own, like the app's dialog", async () => {
    api.createCharacter.mockResolvedValue(character())
    const args = { project: PROJECT, name: 'Lara', genesis: 'G9', gender: 'female' }
    await call('create_character', args)
    expect(api.createCharacter.mock.calls[0][0].data.relFolder).toBe('Lara')
    await call('create_character', { ...args, relFolder: 'heroes/Lara' })
    expect(api.createCharacter.mock.calls[1][0].data.relFolder).toBe('heroes/Lara')
  })
})

describe('rename_character', () => {
  beforeEach(() => {
    api.fetchCharacter.mockResolvedValue(character())
    api.saveCharacter.mockImplementation(async ({ data }) => data.character)
  })

  it('saves the new name and generates with the old one for cleanup', async () => {
    api.fetchCharacterRenameImpact.mockResolvedValue(NO_IMPACT)
    const result = await call('rename_character', {
      project: PROJECT,
      character: 'lara-1',
      newName: ' Kira ',
    })
    expect(result.json.renamed).toBe(true)
    expect(api.saveCharacter.mock.calls[0][0].data.character.name).toBe('Kira')
    expect(api.generateCharacterFiles).toHaveBeenCalledWith({
      data: { projectId: PROJECT, id: 'lara-1', previousName: 'Lara' },
    })
    // Nothing to clear and nothing to repoint: the cleanup is not run at all.
    expect(api.applyCharacterRenameCleanup).not.toHaveBeenCalled()
  })

  it('refuses to delete export files until told to, and names them', async () => {
    api.fetchCharacterRenameImpact.mockResolvedValue({
      ...NO_IMPACT,
      wipes: true,
      targets: [{ path: `${PROJECT}/Lara/export`, kind: 'final', files: 12, bytes: 3400 }],
    })
    const args = { project: PROJECT, character: 'lara-1', newName: 'Kira' }
    const refused = await call('rename_character', args)
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain(`${PROJECT}/Lara/export: 12 files`)
    expect(api.saveCharacter).not.toHaveBeenCalled()

    api.applyCharacterRenameCleanup.mockResolvedValue({
      wiped: [],
      houdiniUpdated: [],
      referencesUpdated: 0,
      namesUpdated: 0,
      warnings: [],
    })
    const done = await call('rename_character', { ...args, confirmClearExports: true })
    expect(done.json.renamed).toBe(true)
    expect(api.applyCharacterRenameCleanup).toHaveBeenCalledWith({
      data: {
        projectId: PROJECT,
        id: 'lara-1',
        previousName: 'Lara',
        previousFolder: `${PROJECT}/Lara`,
      },
    })
  })

  it('is a no-op for the name the character already has', async () => {
    const result = await call('rename_character', {
      project: PROJECT,
      character: 'lara-1',
      newName: 'Lara',
    })
    expect(result.json.renamed).toBe(false)
    expect(api.fetchCharacterRenameImpact).not.toHaveBeenCalled()
  })

  it('refuses while this window supervises an export run of the character', async () => {
    const clear = markExportRun(PROJECT, 'lara-1')
    const result = await call('rename_character', {
      project: PROJECT,
      character: 'lara-1',
      newName: 'Kira',
    })
    clear()
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/run of this character is in progress/)
    expect(api.saveCharacter).not.toHaveBeenCalled()
  })
})

describe('delete_character', () => {
  beforeEach(() => api.fetchCharacter.mockResolvedValue(character()))

  it('needs confirm: true', async () => {
    const result = await call('delete_character', { project: PROJECT, character: 'lara-1' })
    expect(result.isError).toBe(true)
    expect(api.deleteCharacter).not.toHaveBeenCalled()
  })

  it("keeps the user's scenes and Houdini projects unless told otherwise", async () => {
    await call('delete_character', { project: PROJECT, character: 'lara-1', confirm: true })
    expect(api.deleteCharacter).toHaveBeenCalledWith({
      data: { projectId: PROJECT, id: 'lara-1', keepDaz: true, keepHoudini: true },
    })
  })

  it('leaves the open page before deleting, and refuses a dirty one', async () => {
    const order: Array<string> = []
    api.deleteCharacter.mockImplementation(async () => void order.push('delete'))
    const ctx = context({ navigate: vi.fn(async () => void order.push('navigate')) })
    let busy = true
    const unregister = registerOpenEditor({
      projectId: PROJECT,
      characterId: 'lara-1',
      isBusy: () => busy,
      adopt: vi.fn(),
    })
    const args = { project: PROJECT, character: 'lara-1', confirm: true }
    expect((await call('delete_character', args, ctx)).isError).toBe(true)
    expect(order).toEqual([])
    busy = false
    await call('delete_character', args, ctx)
    unregister()
    expect(order).toEqual(['navigate', 'delete'])
  })
})

describe('update_project_settings', () => {
  beforeEach(() => {
    api.fetchProject.mockResolvedValue(PROJECT_INFO)
    api.saveProjectSettings.mockImplementation(async ({ data }) => data)
  })

  it('changes only the fields given', async () => {
    await call('update_project_settings', { project: PROJECT, settings: { assetsEnabled: true } })
    expect(api.saveProjectSettings).toHaveBeenCalledWith({
      data: {
        projectId: PROJECT,
        dazSubdir: 'daz3d',
        houdiniSubdir: 'houdini',
        exportSubdir: 'export',
        createHoudiniSubdir: true,
        assetsEnabled: true,
        dazProductsEnabled: false,
        charactersSubdir: '',
        houdiniPathStyle: 'hip',
      },
    })
  })

  it('refuses an unknown setting instead of dropping it', async () => {
    const result = await call('update_project_settings', {
      project: PROJECT,
      settings: { name: 'Other' },
    })
    expect(result.isError).toBe(true)
    expect(api.saveProjectSettings).not.toHaveBeenCalled()
  })

  it('moves the characters folder only with confirmMoveCharacters', async () => {
    const args = { project: PROJECT, settings: { charactersSubdir: 'assets/characters' } }
    const refused = await call('update_project_settings', args)
    expect(refused.isError).toBe(true)
    expect(api.saveProjectSettings).not.toHaveBeenCalled()
    const done = await call('update_project_settings', { ...args, confirmMoveCharacters: true })
    expect(done.json.movedCharacters).toBe(true)
  })

  it('does not ask for the confirmation when the folder stays where it is', async () => {
    const result = await call('update_project_settings', {
      project: PROJECT,
      settings: { charactersSubdir: '', dazSubdir: 'scenes' },
    })
    expect(result.json.movedCharacters).toBe(false)
  })
})

describe('rename_project', () => {
  it('reports a rename whose scripts folder could not follow as done, with the warning', async () => {
    api.renameProject.mockRejectedValue(new Error('scripts folder is locked'))
    api.fetchProject.mockResolvedValue({ ...PROJECT_INFO, name: 'Kira' })
    const result = await call('rename_project', { project: PROJECT, newName: 'Kira' })
    expect(result.json.warning).toBe('scripts folder is locked')
  })

  it('fails when the name did not change on disk', async () => {
    api.renameProject.mockRejectedValue(new Error('folder not reachable'))
    api.fetchProject.mockResolvedValue(PROJECT_INFO)
    const result = await call('rename_project', { project: PROJECT, newName: 'Kira' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('folder not reachable')
  })
})

describe('show_character', () => {
  it('navigates the window that shows the project', async () => {
    api.fetchCharacter.mockResolvedValue(character())
    const ctx = context()
    await call('show_character', { project: PROJECT, character: 'lara-1' }, ctx)
    expect(ctx.navigate).toHaveBeenCalledWith({ projectId: PROJECT, characterId: 'lara-1' })
  })

  it('refuses in a window showing something else', async () => {
    const ctx = context({ activeProjectDir: vi.fn(async () => '') })
    const result = await call('show_character', { project: PROJECT, character: 'lara-1' }, ctx)
    expect(result.isError).toBe(true)
    expect(ctx.navigate).not.toHaveBeenCalled()
  })
})

describe('the export run tools', () => {
  const SCENE = `${PROJECT}/Lara/daz3d/Lara.duf`
  const selection = {
    mode: 'rom-export',
    scenes: [SCENE],
    houdiniProjects: [],
    houdiniMode: 'export-selected',
    unrealProjects: [],
    unrealSets: [],
    unrealLocated: undefined,
  }
  /** A stand-in for the character's run controller, in a given state. */
  function liveRun(view: Record<string, unknown> = {}) {
    const controller = {
      getSnapshot: () => ({
        pending: null,
        progress: null,
        houdini: null,
        unrealRun: null,
        pipeline: null,
        interrupting: false,
        interrupted: false,
        dazClosing: false,
        ...view,
      }),
      loadHipSets: vi.fn(async () => {}),
      abort: vi.fn(async () => ({ ok: true, message: 'aborted' })),
      interrupt: vi.fn(async () => ({ ok: true, message: 'stopping' })),
    }
    return controller
  }

  beforeEach(() => {
    api.fetchCharacter.mockResolvedValue(
      character({ scenePath: SCENE, exportPath: `${PROJECT}/Lara/export` }),
    )
    api.fetchProject.mockResolvedValue({ id: PROJECT, name: 'Lara', unrealProjects: [] })
    api.fetchExporterJobFiles.mockResolvedValue([])
    api.fetchExportRunnerGate.mockResolvedValue({ blocked: false })
    runs.liveExportRun.mockReturnValue(null)
    runs.exportRunOutcomes.mockReturnValue([])
    runs.exportRunController.mockReturnValue(liveRun())
    runs.planExportRun.mockResolvedValue({ ok: true, selection, notes: ['a note'] })
    runs.isUnrealOnlyRun.mockReturnValue(false)
    runs.launchExportRun.mockResolvedValue({
      outcome: 'started',
      leg: 'daz',
      scenes: 1,
      dazWasRunning: false,
    })
  })

  const args = { project: PROJECT, character: 'lara-1' }

  it('start_export plans, passes the app’s gates and arms the run', async () => {
    const result = await call('start_export', { ...args, scenes: [SCENE] })
    expect(result.isError).toBe(false)
    expect(runs.planExportRun).toHaveBeenCalledWith(
      PROJECT,
      expect.objectContaining({ id: 'lara-1' }),
      [],
      { mode: 'rom-export', scenes: [SCENE] },
    )
    expect(runs.exportRunController).toHaveBeenCalledWith(PROJECT, 'lara-1', 'Lara')
    expect(runs.launchExportRun).toHaveBeenCalledWith(expect.anything(), selection)
    expect(result.json).toMatchObject({
      started: true,
      firstLeg: 'daz',
      daz: 'Daz Studio was started',
      plan: { scenes: [SCENE] },
      notes: ['a note'],
    })
  })

  it('needs the project open in the answering window — a dry run does not', async () => {
    const home = context({ activeProjectDir: vi.fn(async () => '') })
    const result = await call('start_export', args, home)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/not open in a studio window/)
    expect(runs.launchExportRun).not.toHaveBeenCalled()
    expect((await call('start_export', { ...args, dryRun: true }, home)).isError).toBe(false)
  })

  it('dryRun returns the plan and starts nothing', async () => {
    const result = await call('start_export', { ...args, dryRun: true })
    expect(result.json).toMatchObject({ started: false, dryRun: true, plan: { mode: 'rom-export' } })
    expect(runs.launchExportRun).not.toHaveBeenCalled()
    expect(runs.exportRunController).not.toHaveBeenCalled()
  })

  it('refuses what the plan refuses, in the plan’s words', async () => {
    runs.planExportRun.mockResolvedValue({ ok: false, message: 'Nothing to run: no scene.' })
    const result = await call('start_export', args)
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Nothing to run: no scene.')
    expect(runs.launchExportRun).not.toHaveBeenCalled()
  })

  it('refuses while the character has unsaved changes in the app', async () => {
    const unregister = registerOpenEditor({
      projectId: PROJECT,
      characterId: 'lara-1',
      isBusy: () => true,
      adopt: vi.fn(),
    })
    const result = await call('start_export', args)
    unregister()
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/unsaved changes/)
    expect(runs.launchExportRun).not.toHaveBeenCalled()
  })

  it('refuses over a live run, a live job file, and a missing Runner', async () => {
    runs.liveExportRun.mockReturnValue(liveRun())
    expect((await call('start_export', args)).text).toMatch(/already in progress/)
    runs.liveExportRun.mockReturnValue(null)

    api.fetchExporterJobFiles.mockResolvedValue([
      { kind: 'running', fileName: 'running_dth_jobs.json', mayBeLive: true },
    ])
    expect((await call('start_export', args)).text).toMatch(/being worked by Daz Studio/)
    api.fetchExporterJobFiles.mockResolvedValue([])

    api.fetchExportRunnerGate.mockResolvedValue({
      blocked: true,
      reason: 'not-installed',
      bundledVersion: '1.4.0',
      installedVersion: '',
    })
    expect((await call('start_export', args)).text).toMatch(/Runner plugin is not installed/)
    expect(runs.launchExportRun).not.toHaveBeenCalled()
  })

  it('a run that skips Daz needs neither a free Runner nor the plugin', async () => {
    runs.planExportRun.mockResolvedValue({
      ok: true,
      selection: { ...selection, mode: 'houdini-only' },
      notes: [],
    })
    runs.launchExportRun.mockResolvedValue({ outcome: 'started', leg: 'houdini' })
    api.fetchExportRunnerGate.mockResolvedValue({ blocked: true, reason: 'not-installed' })
    const result = await call('start_export', { ...args, mode: 'houdini-only' })
    expect(result.json).toMatchObject({ started: true, firstLeg: 'houdini' })
    expect(api.fetchExporterJobFiles).not.toHaveBeenCalled()
  })

  it('reports a refusal at the handoff as an error', async () => {
    runs.launchExportRun.mockResolvedValue({
      outcome: 'refused',
      message: 'No saved ROM animation for Lara.',
    })
    const result = await call('start_export', args)
    expect(result.isError).toBe(true)
    expect(result.text).toContain('No saved ROM animation for Lara.')
  })

  it('stop_export aborts a job Daz has not claimed, and interrupts one it has', async () => {
    const waiting = liveRun({ pending: true })
    runs.liveExportRun.mockReturnValue(waiting)
    expect((await call('stop_export', args)).json).toEqual({ stopped: 'aborted', message: 'aborted' })
    expect(waiting.interrupt).not.toHaveBeenCalled()

    const working = liveRun({ progress: { state: 'running' } })
    runs.liveExportRun.mockReturnValue(working)
    expect((await call('stop_export', args)).json).toEqual({
      stopped: 'interrupting',
      message: 'stopping',
    })
    expect(working.abort).not.toHaveBeenCalled()
  })

  it('stop_export says so when this window drives no run, or only the Unreal wait is left', async () => {
    expect((await call('stop_export', args)).text).toMatch(/No export run of this character/)
    runs.liveExportRun.mockReturnValue(liveRun({ unrealRun: { state: 'running' } }))
    expect((await call('stop_export', args)).text).toMatch(/Unreal editor’s hands/)
  })

  it('get_export_status carries the live run and what it said', async () => {
    api.fetchExecuteScenes.mockResolvedValue([])
    api.fetchRomRunLog.mockResolvedValue(null)
    runs.liveExportRun.mockReturnValue(
      liveRun({
        houdini: { state: 'running' },
        pipeline: {
          status: 'Houdini; Baking textures 3/12',
          percent: 62,
          kind: 'houdini',
          tasks: [
            { id: 'a', kind: 'daz', label: 'Lara', detail: 'ROM + Export', status: 'done' },
            { id: 'b', kind: 'houdini', label: 'Lara', context: 'Lara.hip', status: 'active' },
          ],
        },
      }),
    )
    runs.exportRunOutcomes.mockReturnValue([
      { atMs: Date.UTC(2026, 11, 7, 9, 0, 0), kind: 'warning', title: 'Exported with warnings', body: 'x' },
    ])
    const result = await call('get_export_status', args)
    expect(result.json.run).toEqual({
      leg: 'houdini',
      status: 'Houdini; Baking textures 3/12',
      percent: 62,
      tasks: [
        { kind: 'daz', label: 'Lara', detail: 'ROM + Export', status: 'done' },
        { kind: 'houdini', label: 'Lara', where: 'Lara.hip', status: 'active' },
      ],
      interrupting: false,
    })
    expect(result.json.said).toEqual([
      { at: '2026-12-07T09:00:00.000Z', kind: 'warning', title: 'Exported with warnings', body: 'x' },
    ])
    // A question never creates a controller — that would adopt a run.
    expect(runs.exportRunController).not.toHaveBeenCalled()
  })

  it('a rename is refused while a run is driven with no page on screen', async () => {
    runs.liveExportRun.mockReturnValue(liveRun())
    const result = await call('rename_character', { ...args, newName: 'Kira' })
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/run of this character is in progress/)
  })
})

describe('mergePatch', () => {
  it('merges objects, replaces arrays and removes on null', () => {
    expect(
      mergePatch(
        { a: 1, nested: { keep: true, drop: 1 }, list: [1, 2, 3] },
        { nested: { drop: null, add: 'x' }, list: [9] },
      ),
    ).toEqual({ a: 1, nested: { keep: true, add: 'x' }, list: [9] })
  })
})
