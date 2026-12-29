import { beforeEach, describe, expect, it, vi } from 'vitest'
import { characterSchema } from '@dth/rom'

import type { Character } from '@dth/rom'
import type { ExportRunController } from './controller.ts'

// Planning and launching a run against a FAKE api layer: the defaults a caller
// without the export panel gets, and which leg a selection starts.

const api = vi.hoisted(() => ({
  executeCharacterJobs: vi.fn(),
  fetchCachedHoudiniScans: vi.fn(),
  fetchExecuteScenes: vi.fn(),
  fetchSceneDthPaths: vi.fn(),
  fetchUnrealSendPlan: vi.fn(),
  fileExists: vi.fn(),
  generateCharacterFiles: vi.fn(),
  verifyDazExportsLanded: vi.fn(),
}))
vi.mock('#/lib/rom/api.ts', () => api)

const { launchExportRun, planExportRun } = await import('./start.ts')

const PROJECT = 'D:/Work/Lara'
const A = 'D:/Work/Lara/Lara/daz3d/Lara.duf'
const B = 'D:/Work/Lara/Lara/daz3d/LaraNaked.duf'
const HIP_A = 'D:/Work/Lara/Lara/houdini/Lara.hip'
const HIP_B = 'D:/Work/Lara/Lara/houdini/LaraNaked.hip'
const UE = 'D:/UE/Game/Game.uproject'
const DTH_A = 'd:/work/lara/lara/export/lara.dth'
const DTH_B = 'd:/work/lara/lara/export/laranaked.dth'

function lara(overrides: Partial<Character> = {}): Character {
  return characterSchema.parse({
    id: 'lara-1',
    name: 'Lara',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    scenePath: A,
    extraScenes: [B],
    houdiniProjects: [HIP_A, HIP_B],
    exportPath: 'D:/Work/Lara/Lara/export',
    ...overrides,
  })
}

const sceneRow = (scenePath: string, overrides: Record<string, unknown> = {}) => ({
  scenePath,
  primary: scenePath === A,
  affected: false,
  missing: false,
  romExists: true,
  romUnexported: false,
  exportExists: true,
  hairExport: scenePath === A,
  ...overrides,
})

function controller(): ExportRunController & {
  begin: ReturnType<typeof vi.fn>
  beginHoudiniQueue: ReturnType<typeof vi.fn>
  beginUnrealOnly: ReturnType<typeof vi.fn>
} {
  return {
    projectId: PROJECT,
    characterId: 'lara-1',
    begin: vi.fn(),
    beginHoudiniQueue: vi.fn(),
    beginUnrealOnly: vi.fn(),
  } as never
}

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchExecuteScenes.mockResolvedValue([sceneRow(A, { affected: true }), sceneRow(B)])
  api.fetchCachedHoudiniScans.mockResolvedValue([
    { hipPath: HIP_A, imports: [DTH_A], exportSets: ['Lara'] },
    { hipPath: HIP_B, imports: [DTH_B], exportSets: ['LaraNaked'] },
  ])
  api.fetchSceneDthPaths.mockResolvedValue({
    [A.toLowerCase()]: DTH_A,
    [B.toLowerCase()]: DTH_B,
  })
  api.fileExists.mockResolvedValue(true)
  api.fetchUnrealSendPlan.mockResolvedValue({ sets: ['Lara'], located: { [UE]: { Lara: '/Game/Lara' } } })
  api.verifyDazExportsLanded.mockResolvedValue([])
  api.generateCharacterFiles.mockResolvedValue({ scriptsError: null })
  api.executeCharacterJobs.mockResolvedValue({ scenes: [A], dazLaunched: true, dazWasRunning: false })
})

describe('planExportRun', () => {
  it('defaults to the changed scenes and the Houdini projects importing them — and sends nothing', async () => {
    const plan = await planExportRun(PROJECT, lara(), [UE], {})
    expect(plan).toMatchObject({
      ok: true,
      selection: {
        mode: 'rom-export',
        scenes: [A],
        houdiniMode: 'export-selected',
        houdiniProjects: [HIP_A],
        unrealProjects: [],
        unrealSets: [],
      },
    })
  })

  it('keeps a project nobody has scanned — unknown is not "imports nothing"', async () => {
    api.fetchCachedHoudiniScans.mockResolvedValue([
      { hipPath: HIP_B, imports: [DTH_B], exportSets: ['LaraNaked'] },
    ])
    const plan = await planExportRun(PROJECT, lara(), [], {})
    expect(plan.ok && plan.selection.houdiniProjects).toEqual([HIP_A])
  })

  it('runs named scenes in the character’s order, in the linked spelling', async () => {
    const plan = await planExportRun(PROJECT, lara(), [], {
      scenes: [B.replaceAll('/', '\\'), A.toUpperCase()],
    })
    expect(plan.ok && plan.selection.scenes).toEqual([A, B])
    expect(plan.ok && plan.selection.houdiniProjects).toEqual([HIP_A, HIP_B])
  })

  it('refuses what is not linked', async () => {
    expect(await planExportRun(PROJECT, lara(), [], { scenes: ['D:/Other.duf'] })).toMatchObject({
      ok: false,
      message: expect.stringContaining('Not a scene linked'),
    })
    expect(
      await planExportRun(PROJECT, lara(), [], { houdiniProjects: ['D:/Other.hip'] }),
    ).toMatchObject({ ok: false, message: expect.stringContaining('Not a Houdini project linked') })
    expect(await planExportRun(PROJECT, lara(), [UE], { unrealProjects: ['D:/X.uproject'] })).toMatchObject(
      { ok: false, message: expect.stringContaining('Not an Unreal project linked') },
    )
  })

  it('refuses a run with nothing to do rather than starting an empty one', async () => {
    api.fetchExecuteScenes.mockResolvedValue([sceneRow(A), sceneRow(B)])
    expect(await planExportRun(PROJECT, lara(), [], {})).toMatchObject({
      ok: false,
      message: expect.stringContaining('no scene has outstanding work'),
    })
  })

  it('a Daz-only mode takes no Houdini project and no Unreal send', async () => {
    const plan = await planExportRun(PROJECT, lara(), [UE], { mode: 'rom-only', scenes: [A] })
    expect(plan).toMatchObject({
      ok: true,
      selection: { houdiniMode: 'skip', houdiniProjects: [], unrealProjects: [] },
    })
    expect(
      await planExportRun(PROJECT, lara(), [UE], { mode: 'rom-only', scenes: [A], unrealProjects: [UE] }),
    ).toMatchObject({ ok: false, message: expect.stringContaining('nothing to send to Unreal') })
    expect(
      await planExportRun(PROJECT, lara(), [], { mode: 'hair-only', scenes: [B] }),
    ).toMatchObject({ ok: false, message: expect.stringContaining('"Export hair items" is off') })
  })

  it('names the sets an Unreal send hands over from what the chosen projects write', async () => {
    const plan = await planExportRun(PROJECT, lara(), [UE], { scenes: [A], unrealProjects: [UE] })
    expect(plan).toMatchObject({
      ok: true,
      selection: {
        unrealProjects: [UE],
        unrealSets: ['Lara'],
        unrealLocated: { [UE]: { Lara: '/Game/Lara' } },
      },
    })
  })

  it('…says so when it cannot name them, and refuses when it knows there are none', async () => {
    api.fetchCachedHoudiniScans.mockResolvedValue([])
    const unknown = await planExportRun(PROJECT, lara(), [UE], { scenes: [A], unrealProjects: [UE] })
    expect(unknown.ok && unknown.selection.unrealSets).toEqual([])
    expect(unknown.ok && unknown.notes.join(' ')).toMatch(/every set in the export folder/)

    api.fetchUnrealSendPlan.mockResolvedValue({ sets: [], located: {} })
    expect(
      await planExportRun(PROJECT, lara(), [UE], {
        mode: 'houdini-only',
        houdiniMode: 'skip',
        unrealProjects: [UE],
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining('no last export to send') })
  })
})

describe('launchExportRun', () => {
  const selection = {
    mode: 'rom-export' as const,
    scenes: [A],
    houdiniProjects: [HIP_A],
    houdiniMode: 'export-selected' as const,
    unrealProjects: [] as Array<string>,
    unrealSets: [] as Array<string>,
    unrealLocated: undefined,
  }

  it('hands a Daz run to the Runner and arms it on the controller', async () => {
    const run = controller()
    expect(await launchExportRun(run, selection)).toEqual({
      outcome: 'started',
      leg: 'daz',
      scenes: 1,
      dazWasRunning: false,
    })
    expect(api.executeCharacterJobs).toHaveBeenCalledWith({
      data: expect.objectContaining({ scenes: [A], mode: 'rom-export', houdiniProjects: [HIP_A] }),
    })
    expect(run.begin).toHaveBeenCalledWith(
      expect.objectContaining({ scenes: [A], houdiniProjects: [HIP_A], dazLaunched: true }),
    )
  })

  it.each(['rom-export', 'rom-only'] as const)(
    'writes the Daz scripts fresh before the handoff that builds a ROM (%s)',
    async (mode) => {
      await launchExportRun(controller(), { ...selection, mode })
      expect(api.generateCharacterFiles).toHaveBeenCalledWith({
        data: { projectId: PROJECT, id: 'lara-1' },
      })
      expect(api.generateCharacterFiles.mock.invocationCallOrder[0]).toBeLessThan(
        api.executeCharacterJobs.mock.invocationCallOrder[0],
      )
    },
  )

  it.each(['export-only', 'hair-only', 'houdini-only'] as const)(
    'leaves the files alone when no ROM is built (%s)',
    async (mode) => {
      await launchExportRun(controller(), { ...selection, mode })
      expect(api.generateCharacterFiles).not.toHaveBeenCalled()
    },
  )

  it('starts nothing when the scripts could not be written', async () => {
    api.generateCharacterFiles.mockResolvedValue({ scriptsError: 'The library is offline' })
    const run = controller()
    expect(await launchExportRun(run, selection)).toMatchObject({
      outcome: 'refused',
      description: 'The library is offline',
    })
    expect(api.executeCharacterJobs).not.toHaveBeenCalled()
    expect(run.begin).not.toHaveBeenCalled()
  })

  it('"Skip Houdini" names no Houdini leg in the handoff', async () => {
    const run = controller()
    await launchExportRun(run, { ...selection, houdiniMode: 'skip' })
    expect(api.executeCharacterJobs.mock.calls[0][0].data.houdiniProjects).toEqual([])
    expect(run.begin.mock.calls[0][0].houdiniProjects).toEqual([])
  })

  it('"Skip Daz" starts the Houdini queue — after checking the export really landed', async () => {
    const run = controller()
    expect(await launchExportRun(run, { ...selection, mode: 'houdini-only' })).toEqual({
      outcome: 'started',
      leg: 'houdini',
    })
    expect(api.executeCharacterJobs).not.toHaveBeenCalled()
    expect(run.beginHoudiniQueue).toHaveBeenCalledWith([HIP_A], [A], [], [], undefined)

    api.verifyDazExportsLanded.mockResolvedValue([
      { scene: A, label: 'Lara', reason: 'the .dth is empty' },
    ])
    const refused = await launchExportRun(controller(), { ...selection, mode: 'houdini-only' })
    expect(refused).toMatchObject({
      outcome: 'refused',
      message: expect.stringContaining('did not land for Lara'),
    })
  })

  it('"Export only" re-probes for the saved ROM animation and hands the fresh status back', async () => {
    const fresh = [sceneRow(A, { romExists: false }), sceneRow(B)]
    api.fetchExecuteScenes.mockResolvedValue(fresh)
    const run = controller()
    expect(await launchExportRun(run, { ...selection, mode: 'export-only' })).toEqual({
      outcome: 'refused',
      fresh,
      message: 'No saved ROM animation for Lara — run a ROM build first, or unselect it.',
    })
    expect(run.begin).not.toHaveBeenCalled()
  })

  it('no scenes + "Skip Houdini" is the Unreal-only send', async () => {
    const run = controller()
    expect(
      await launchExportRun(run, {
        ...selection,
        scenes: [],
        houdiniMode: 'skip',
        unrealProjects: [UE],
        unrealSets: ['Lara'],
      }),
    ).toEqual({ outcome: 'started', leg: 'unreal' })
    expect(run.beginUnrealOnly).toHaveBeenCalledWith([UE], ['Lara'], undefined)
  })
})
