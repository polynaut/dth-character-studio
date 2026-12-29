import { beforeEach, describe, expect, it, vi } from 'vitest'

// A Shape Transfer run through the real api, with Daz Studio played by the test:
// what it is started with, how the run ends, and what stays with the shape.

const files = new Map<string, string>()
let dazRunning = false
/** What "Daz Studio" does once it is started with the script. */
let onLaunch: (job: Job) => void = () => {}
const launches: Array<Record<string, unknown>> = []

const norm = (p: string) => p.replace(/\\/g, '/')

vi.mock('@tauri-apps/api/path', () => ({ appLocalDataDir: async () => '/appdata', sep: () => '/' }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '0.0.0' }))
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  convertFileSrc: (p: string) => p,
  invoke: async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === 'daz_studio_running') return dazRunning
    if (cmd !== 'launch_daz_studio') return null
    launches.push(args)
    dazRunning = true
    onLaunch(jobIn(files.get(norm(String(args.scenePath)))!))
    return 'DAZStudio.exe'
  },
}))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async (p: string) => files.has(norm(p)),
  mkdir: async () => {},
  readTextFile: async (p: string) => {
    const v = files.get(norm(p))
    if (v == null) throw new Error(`ENOENT ${p}`)
    return v
  },
  writeTextFile: async (p: string, c: string) => void files.set(norm(p), c),
  remove: async (p: string) => void files.delete(norm(p)),
  rename: async (a: string, b: string) => {
    files.set(norm(b), files.get(norm(a)) ?? '')
    files.delete(norm(a))
  },
  stat: async () => ({ isDirectory: false, isFile: true, mtime: new Date(0) }),
  readDir: async () => [],
}))
vi.mock('@tauri-apps/plugin-shell', () => ({ open: async () => {} }))

const { existingTransferMorphs, fetchShapeTransferSetup, listAssets, runShapeTransfer } =
  await import('./api')
const { morphNameProblem, parseTransferResult, shapeTransferScript, transferMorphPath } =
  await import('./shape-transfer.ts')

interface Job {
  runId: string
  resultPath: string
  morphName: string
  resetMorphs: Array<string>
}
function jobIn(script: string): Job {
  return JSON.parse(/var oJob = (.*);/.exec(script)![1]) as Job
}

const PROJECT = '/games/Demo'
const LIBRARY = '/library'
const PLUGIN = '/daz6/plugins/dsp_dzshapetransfer.dll'
const REGISTRY = `${PROJECT}/.assets/assets.json`
const SHAPE = {
  id: 'lara',
  kind: 'shape',
  shape: { genesis: 'G8.1', gender: 'female' },
  name: 'Lara',
  scenePath: '/scenes/Lara.duf',
}

const report = (job: Job, extra: object) =>
  files.set(
    job.resultPath,
    JSON.stringify({
      runId: job.runId,
      stage: 'waiting',
      error: '',
      morphs: [],
      resetDials: [],
      drivenDials: [],
      poseDials: [],
      posed: false,
      proportionHeight: 0,
      ...extra,
    }),
  )
const MORPH = { kind: 'body', name: 'Lara Body', file: transferMorphPath(LIBRARY, 'Lara Body') }

function transfer(extra: object = {}, signal = new AbortController().signal) {
  const stages: Array<string> = []
  const done = runShapeTransfer({
    data: {
      projectId: PROJECT,
      assetId: 'lara',
      morphName: 'Lara',
      headMorph: false,
      resetMorphs: ['Nipple'],
      ...extra,
    },
    signal,
    onStage: (stage) => stages.push(stage),
  })
  // Settled either way before the timers run, so a rejection is never unhandled.
  done.catch(() => {})
  return { done, stages }
}
const shape = async () => (await listAssets({ data: { projectId: PROJECT } }))[0]

beforeEach(() => {
  vi.useFakeTimers()
  files.clear()
  launches.length = 0
  dazRunning = false
  onLaunch = () => {}
  files.set(
    '/appdata/settings.json',
    JSON.stringify({
      dazInstallFolder: '/daz6',
      dazLibraryFolder: LIBRARY,
      prepareTransferMorphs: ['Nipple'],
    }),
  )
  files.set(PLUGIN, 'dll')
  files.set(`${PROJECT}/Demo.dcsp`, JSON.stringify({ schemaVersion: 1, id: 'demo', name: 'Demo' }))
  files.set(REGISTRY, JSON.stringify([SHAPE]))
  files.set(SHAPE.scenePath, 'scene')
})

describe('the script of one run', () => {
  it('carries the job as ASCII, whatever is in a path or a name', () => {
    const job = {
      runId: 'r',
      resultPath: '/x/$&.json',
      scenePath: 'D:/Künstler/"Lära".duf',
      libraryDir: LIBRARY,
      morphName: 'Lära $1',
      headMorph: true,
      resetMorphs: ['Nipple'],
    }
    const script = shapeTransferScript(job)
    expect(script).toMatch(/^[\n\t\x20-\x7e]*$/)
    expect(jobIn(script)).toMatchObject(job)
    // A broken template would otherwise only show in Daz.
    // oxlint-disable-next-line no-implied-eval -- parsed, never run
    expect(() => new Function(script)).not.toThrow()
  })

  it('reads only a complete result of its own run', () => {
    const job = { runId: 'mine', resultPath: '/r', morphName: '', resetMorphs: [] }
    report(job, {})
    const text = files.get('/r')!
    expect(parseTransferResult(text, 'mine')?.stage).toBe('waiting')
    expect(parseTransferResult(text, 'other')).toBeNull()
    expect(parseTransferResult(text.slice(0, 40), 'mine')).toBeNull()
  })

  it('refuses a name that is no file name', () => {
    expect(morphNameProblem('Lara Croft')).toBe('')
    expect(morphNameProblem(' ')).not.toBe('')
    expect(morphNameProblem('Lara/Croft')).not.toBe('')
  })
})

describe('a transfer', () => {
  it('starts the active Daz Studio, follows the stages and records the morph', async () => {
    onLaunch = (job) => {
      report(job, {})
      setTimeout(() => {
        report(job, {
          stage: 'done',
          morphs: [MORPH],
          resetDials: [{ name: 'PBMLegsLength', label: 'Legs Length', value: 0.5 }],
          proportionHeight: 0.235,
        })
      }, 2500)
    }
    const { done, stages } = transfer()
    await vi.advanceTimersByTimeAsync(4000)
    expect((await done).morphs).toEqual([MORPH])
    expect(stages).toEqual(['waiting', 'waiting', 'done'])
    expect(launches).toEqual([
      { installFolder: '/daz6', scenePath: '/appdata/shape-transfer.dsa' },
    ])
    expect((await shape()).transfer).toEqual({
      morphs: [MORPH],
      resetDials: [{ name: 'PBMLegsLength', label: 'Legs Length', value: 0.5 }],
      proportionHeight: 0.235,
    })
    // The list equals the one in Settings, so the shape keeps following it.
    expect((await shape()).resetMorphs).toBeUndefined()
  })

  it('returns a cancelled conversion as failed and keeps the earlier transfer', async () => {
    const earlier = { morphs: [MORPH], resetDials: [], proportionHeight: 0 }
    files.set(REGISTRY, JSON.stringify([{ ...SHAPE, transfer: earlier }]))
    onLaunch = (job) => report(job, { stage: 'failed', error: 'No morph was created' })
    const { done } = transfer({ resetMorphs: ['Nipple', 'Hips'] })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await done).error).toBe('No morph was created')
    expect(await shape()).toMatchObject({ transfer: earlier, resetMorphs: ['Nipple', 'Hips'] })
  })

  it('ends when Daz Studio is closed, and puts the earlier morph back', async () => {
    files.set(`${MORPH.file}.dthprev`, 'earlier')
    onLaunch = (job) => {
      report(job, {})
      setTimeout(() => (dazRunning = false), 1500)
    }
    const { done } = transfer()
    await vi.advanceTimersByTimeAsync(3000)
    await expect(done).rejects.toThrow('was closed before the transfer finished')
    expect(files.get(MORPH.file)).toBe('earlier')
  })

  it('gives up on a Daz Studio that never starts', async () => {
    onLaunch = () => (dazRunning = false)
    const { done } = transfer()
    await vi.advanceTimersByTimeAsync(62_000)
    await expect(done).rejects.toThrow('did not start')
  })

  it('stops waiting on request', async () => {
    const controller = new AbortController()
    onLaunch = (job) => report(job, {})
    const { done } = transfer({}, controller.signal)
    await vi.advanceTimersByTimeAsync(1500)
    controller.abort()
    await vi.advanceTimersByTimeAsync(1000)
    await expect(done).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('starts nothing while Daz Studio is open or can’t transfer', async () => {
    dazRunning = true
    await expect(transfer().done).rejects.toThrow('Close Daz Studio first')
    dazRunning = false
    files.delete(PLUGIN)
    expect((await fetchShapeTransferSetup()).problem).toContain('no Shape Transfer utility')
    await expect(transfer().done).rejects.toThrow('no Shape Transfer utility')
    expect(launches).toEqual([])
  })

  it('names the morphs it would replace', async () => {
    files.set(MORPH.file, 'earlier')
    expect(await existingTransferMorphs('Lara', true)).toEqual(['Lara Body'])
  })
})
