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
}))
vi.mock('#/lib/rom/api.ts', () => api)

const { callTool, listTools, mergePatch, UnknownToolError } = await import('./tools.ts')
const { registerOpenEditor } = await import('./open-editor.ts')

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
      'generate_character_files',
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
