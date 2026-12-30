import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The run controller against a FAKE api layer: what moved out of the character
// page is pinned by the Playwright smoke specs (they drive the real button);
// these pin what the move ADDED — a run that needs no page, the registry, and
// the hand-over of a finished state another character's poll drew.

const api = vi.hoisted(() => ({
  abortExporterJobs: vi.fn(),
  adoptHoudiniRun: vi.fn(),
  adoptUnrealImports: vi.fn(),
  awaitBatchPickup: vi.fn(),
  ensureExportSupervisor: vi.fn(),
  exporterJobsPending: vi.fn(),
  fetchExportRunProgress: vi.fn(),
  dismissUnrealImport: vi.fn(),
  fetchCachedHoudiniScans: vi.fn(),
  fetchUnrealImportProgress: vi.fn(),
  fetchHoudiniRunProgress: vi.fn(),
  interruptExportRun: vi.fn(),
  launchDazForPendingJobs: vi.fn(),
  pendingExportHandoffState: vi.fn(),
  verifyDazExportsLanded: vi.fn(),
  openUnrealForPendingJob: vi.fn(),
  scanCharacterHoudiniProjects: vi.fn(),
  startHoudiniExport: vi.fn(),
  startUnrealImport: vi.fn(),
  watchExportRunFiles: vi.fn(),
}))
vi.mock('#/lib/rom/api.ts', () => api)
const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: toasts }))

const { exportRunController, exportRunOutcomes, liveExportRun, resetExportRunControllers } =
  await import('./controller.ts')

const PROJECT = 'D:/Work/Lara'
const SCENE = 'D:/Work/Lara/Lara/daz3d/Lara.duf'
const HIP = 'D:/Work/Lara/Lara/houdini/Lara.hip'

const start = (overrides: Record<string, unknown> = {}) => ({
  scenes: [SCENE],
  houdiniProjects: [] as Array<string>,
  houdiniScenes: [SCENE],
  unrealProjects: [] as Array<string>,
  unrealSets: [] as Array<string>,
  unrealLocated: undefined,
  mode: 'rom-export' as const,
  dazLaunched: true,
  dazWasRunning: false,
  ...overrides,
})

const running = (characterId: string) => ({
  state: 'running',
  characterId,
  total: 1,
  progress: 40,
  processed: 0,
  done: 0,
  failed: 0,
  startedAtMs: 1,
  rows: [{ scenePath: SCENE, status: 'running' }],
  scenes: [SCENE],
  houdiniProjects: [],
  mode: 'rom-export',
})

const finished = (characterId: string, overrides: Record<string, unknown> = {}) => ({
  state: 'finished',
  characterId,
  total: 1,
  interrupted: false,
  elapsedMs: 65_000,
  startedAtMs: 1,
  failed: 0,
  failedScenes: [],
  scriptFailures: [],
  errors: [],
  houdiniProjects: [],
  houdiniMode: 'export-selected',
  scenes: [SCENE],
  mode: 'rom-export',
  unrealProjects: [],
  unrealSets: [],
  ...overrides,
})

/** Let every pending promise chain settle (the polls are several awaits deep). */
async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  resetExportRunControllers()
  api.adoptHoudiniRun.mockResolvedValue(null)
  api.adoptUnrealImports.mockResolvedValue([])
  api.exporterJobsPending.mockResolvedValue(false)
  api.fetchExportRunProgress.mockResolvedValue(null)
  api.fetchHoudiniRunProgress.mockResolvedValue(null)
  api.fetchCachedHoudiniScans.mockResolvedValue([])
  api.verifyDazExportsLanded.mockResolvedValue([])
  api.watchExportRunFiles.mockResolvedValue(null)
  api.awaitBatchPickup.mockResolvedValue(true)
  api.launchDazForPendingJobs.mockResolvedValue(true)
  api.pendingExportHandoffState.mockResolvedValue('waiting')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a run with no page on screen', () => {
  it('is driven to its finish report by the controller alone', async () => {
    const run = exportRunController(PROJECT, 'lara-1', 'Lara')
    api.exporterJobsPending.mockResolvedValue(true)
    api.fetchExportRunProgress.mockResolvedValue({ state: 'pending', characterId: 'lara-1', total: 1 })
    run.begin(start())
    await settle()
    expect(liveExportRun(PROJECT, 'lara-1')).toBe(run)
    expect(run.getSnapshot().pending).toBe(true)
    expect(run.getSnapshot().pipeline?.tasks.map((task) => task.label)).toEqual(['Lara'])

    api.exporterJobsPending.mockResolvedValue(false)
    api.fetchExportRunProgress.mockResolvedValue(running('lara-1'))
    await vi.advanceTimersByTimeAsync(2500)
    await settle()
    expect(run.getSnapshot().progress?.progress).toBe(40)

    api.fetchExportRunProgress.mockResolvedValueOnce(finished('lara-1')).mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(2500)
    await settle()
    expect(toasts.success).toHaveBeenCalledWith(
      // No page is showing this character, so the report names it.
      'Lara — DTH Export finished — 1 scene exported in 1m 05s.',
      expect.objectContaining({ id: 'dth-export-finished' }),
    )
    expect(exportRunOutcomes(PROJECT, 'lara-1').at(-1)).toMatchObject({
      kind: 'success',
      title: 'DTH Export finished — 1 scene exported in 1m 05s.',
    })
    // Over: nothing left to drive, and nothing left polling.
    expect(liveExportRun(PROJECT, 'lara-1')).toBeNull()
    const polls = api.fetchExportRunProgress.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(api.fetchExportRunProgress.mock.calls.length).toBe(polls)
  })

  it('continues into the Houdini queue, and reports once at the very end', async () => {
    const run = exportRunController(PROJECT, 'lara-1', 'Lara')
    api.startHoudiniExport.mockResolvedValue({ jobFile: 'job.json', scenes: 1 })
    api.fetchExportRunProgress
      .mockResolvedValueOnce(finished('lara-1', { houdiniProjects: [HIP] }))
      .mockResolvedValue(null)
    run.begin(start({ houdiniProjects: [HIP] }))
    await settle()
    expect(api.startHoudiniExport).toHaveBeenCalledWith({
      data: expect.objectContaining({ hipPath: HIP, scenes: [SCENE], remaining: [] }),
    })
    expect(toasts.success).not.toHaveBeenCalled()
    expect(run.getSnapshot().houdini).toMatchObject({ state: 'starting' })

    api.fetchHoudiniRunProgress
      .mockResolvedValueOnce({
        state: 'finished',
        characterId: 'lara-1',
        scenes: 1,
        summary: '1 network exported',
        failed: 0,
        problems: [],
        networks: [],
        elapsedMs: 120_000,
        cancelled: false,
      })
      .mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(2500)
    await settle()
    expect(toasts.success).toHaveBeenCalledTimes(1)
    expect(toasts.success.mock.calls[0][0]).toBe('Lara — DTH Export finished in 3m 05s.')
    expect(toasts.success.mock.calls[0][1].description).toBe(
      'Daz: 1/1 scene exported in 1m 05s\nLara: 1 network exported in 2m 00s',
    )
    expect(liveExportRun(PROJECT, 'lara-1')).toBeNull()
  })
})

describe('a batch the running Daz never picks up', () => {
  /** Armed against a Daz that is shutting down, with no page on screen. */
  async function unclaimedRun() {
    const run = exportRunController(PROJECT, 'lara-1', 'Lara')
    api.exporterJobsPending.mockResolvedValue(true)
    api.fetchExportRunProgress.mockResolvedValue({ state: 'pending', characterId: 'lara-1', total: 1 })
    api.awaitBatchPickup.mockResolvedValue(false)
    run.begin(start({ dazLaunched: false, dazWasRunning: true }))
    await settle()
    return run
  }

  it('waits the exit out and starts a fresh Daz itself', async () => {
    const run = await unclaimedRun()
    expect(run.getSnapshot().dazClosing).toEqual({ phase: 'waiting', problem: null })
    expect(api.launchDazForPendingJobs).not.toHaveBeenCalled()

    api.pendingExportHandoffState.mockResolvedValue('launch')
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.launchDazForPendingJobs).toHaveBeenCalledTimes(1)
    expect(run.getSnapshot().dazClosing?.phase).toBe('starting')

    api.pendingExportHandoffState.mockResolvedValue('working')
    await vi.advanceTimersByTimeAsync(1000)
    expect(run.getSnapshot().dazClosing).toBeNull()
    expect(toasts.success.mock.calls[0][0]).toContain('Daz Studio started')
  })

  it.each([
    ['the run is aborted', (run: ReturnType<typeof exportRunController>) => run.abort()],
    ['the dialog is closed', async (run: ReturnType<typeof exportRunController>) => run.dazCloseCancelled()],
  ])('never starts Daz once %s', async (_, leave) => {
    const run = await unclaimedRun()
    await leave(run)
    api.pendingExportHandoffState.mockResolvedValue('launch')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(run.getSnapshot().dazClosing).toBeNull()
    expect(api.launchDazForPendingJobs).not.toHaveBeenCalled()
  })

  it('ignores a claim wait that times out after its run was aborted', async () => {
    const run = exportRunController(PROJECT, 'lara-1', 'Lara')
    let answer: (claimed: boolean) => void = () => {}
    api.awaitBatchPickup.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)))
    run.begin(start({ dazLaunched: false, dazWasRunning: true }))
    await settle()
    await run.abort()
    answer(false)
    await settle()
    expect(run.getSnapshot().dazClosing).toBeNull()
    expect(api.pendingExportHandoffState).not.toHaveBeenCalled()
  })
})

describe('the one job-file slot, shared by every controller', () => {
  it('hands a finish drawn by another character’s poll to the run’s own controller', async () => {
    const owner = exportRunController(PROJECT, 'lara-1', 'Lara')
    api.fetchExportRunProgress.mockResolvedValue(running('lara-1'))
    owner.begin(start())
    await settle()
    expect(owner.getSnapshot().progress).not.toBeNull()

    // Another character's page is on screen and polls first: the api layer
    // yields the finished state exactly once, to whoever asks.
    const other = exportRunController(PROJECT, 'kira-1', 'Kira')
    const detach = other.attach()
    api.fetchExportRunProgress.mockResolvedValueOnce(finished('lara-1')).mockResolvedValue(null)
    await other.refresh()
    await settle()
    expect(exportRunOutcomes(PROJECT, 'lara-1').at(-1)).toMatchObject({
      title: 'DTH Export finished — 1 scene exported in 1m 05s.',
    })
    expect(exportRunOutcomes(PROJECT, 'kira-1')).toEqual([])
    expect(other.getSnapshot().progress).toBeNull()
    detach()
  })
})

describe('the registry', () => {
  it('keeps a controller only while a view is attached or a run of its own is live', async () => {
    const run = exportRunController(PROJECT, 'lara-1')
    expect(exportRunController(PROJECT.toUpperCase(), 'lara-1')).toBe(run)
    const detach = run.attach()
    await settle()
    // Showing another character's batch on the button is not a run of ours.
    expect(liveExportRun(PROJECT, 'lara-1')).toBeNull()
    detach()
    expect(exportRunController(PROJECT, 'lara-1')).not.toBe(run)
  })

  it('adopts a Houdini leg a reload left behind when a view attaches — not for a question', async () => {
    expect(liveExportRun(PROJECT, 'lara-1')).toBeNull()
    expect(api.adoptHoudiniRun).not.toHaveBeenCalled()
    api.adoptHoudiniRun.mockResolvedValue({
      hipPath: HIP,
      remaining: [],
      sceneScope: [SCENE],
      reportLines: ['Daz: 1/1 scene exported'],
      anyFailed: false,
      unrealProjects: [],
      unrealSets: [],
      startedAtMs: 5,
    })
    const run = exportRunController(PROJECT, 'lara-1')
    const detach = run.attach()
    await settle()
    expect(run.getSnapshot().houdini).toEqual({ state: 'starting', startedAtMs: 5 })
    expect(liveExportRun(PROJECT, 'lara-1')).toBe(run)
    // The page goes; the leg keeps being driven.
    detach()
    expect(liveExportRun(PROJECT, 'lara-1')).toBe(run)
  })
})

describe('stopping', () => {
  it('abort deletes the waiting job and ends the run', async () => {
    const run = exportRunController(PROJECT, 'lara-1')
    api.exporterJobsPending.mockResolvedValue(true)
    api.fetchExportRunProgress.mockResolvedValue({ state: 'pending', characterId: 'lara-1', total: 1 })
    run.begin(start())
    await settle()
    api.abortExporterJobs.mockResolvedValue(undefined)
    api.exporterJobsPending.mockResolvedValue(false)
    api.fetchExportRunProgress.mockResolvedValue(null)
    expect(await run.abort()).toEqual({
      ok: true,
      message: 'Pending export jobs aborted — the job file was deleted.',
    })
    expect(api.abortExporterJobs).toHaveBeenCalledWith({ data: { projectId: PROJECT, id: 'lara-1' } })
    expect(run.getSnapshot().pipeline).toBeNull()
    expect(liveExportRun(PROJECT, 'lara-1')).toBeNull()
  })

  it('interrupt drops the queued Unreal send, and says so', async () => {
    const run = exportRunController(PROJECT, 'lara-1')
    api.fetchExportRunProgress.mockResolvedValue(running('lara-1'))
    run.begin(start({ unrealProjects: ['D:/UE/Game/Game.uproject'], unrealSets: ['Lara'] }))
    await settle()
    api.interruptExportRun.mockResolvedValue(undefined)
    const result = await run.interrupt()
    expect(result.ok).toBe(true)
    expect(result.message).toBe(
      'Stopping the export at the next safe point — the send to 1 Unreal project will not start.',
    )
    expect(run.getSnapshot().interrupting).toBe(true)
    expect(run.getSnapshot().interrupted).toBe(true)
  })

  it('a failed interrupt drops nothing', async () => {
    const run = exportRunController(PROJECT, 'lara-1')
    api.fetchExportRunProgress.mockResolvedValue(running('lara-1'))
    run.begin(start())
    await settle()
    api.interruptExportRun.mockRejectedValue(new Error('disk full'))
    expect(await run.interrupt()).toEqual({
      ok: false,
      message: "Couldn't interrupt the export: disk full",
    })
    expect(run.getSnapshot().interrupting).toBe(false)
  })
})
