import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import graftPicker from './runtime/DthScanMorphs.dsa?raw'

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

const {
  applyShape,
  existingTransferMorphs,
  fetchShapeTransferSetup,
  listAssets,
  runShapeTransfer,
} = await import('./api')
const { GENITALIA_GRAFT, appliedDials, applyShapeScript, dialValues } = await import('./apply-shape.ts')
const {
  morphNameProblem,
  parseRunResult,
  shapeTransferScript,
  transferMorphPath,
  transferResultSchema,
} = await import('./shape-transfer.ts')

interface Job {
  runId: string
  resultPath: string
  morphName: string
  resetDials: Array<string>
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
const LEGS = {
  name: 'PBMLegsLength',
  target: { name: 'body_bs_ProportionLegsLength', label: 'Proportion Legs Length', factor: 0.83 },
}
const MORPH = { kind: 'body', name: 'Lara Body', file: transferMorphPath(LIBRARY, 'Lara Body') }

const EARLIER = {
  at: '2026-12-01T10:00:00.000Z',
  morphs: [MORPH],
  resetDials: [
    { name: 'PBMLegsLength', label: 'Legs Length', value: 0.5 },
    { name: 'Nipples Tip Adjust', label: 'Nipples Tip Adjust', value: 0.46 },
  ],
  proportionHeight: 0.235,
}

function transfer(extra: object = {}, signal = new AbortController().signal) {
  const stages: Array<string> = []
  const done = runShapeTransfer({
    data: {
      projectId: PROJECT,
      assetId: 'lara',
      morphName: 'Lara',
      headMorph: false,
      reset: [LEGS],
      choices: {},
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
      resetDials: ['PBMLegsLength', 'pCTRLBreastsUp-Down'],
    }
    const script = shapeTransferScript(job)
    expect(script).toMatch(/^[\n\t\x20-\x7e]*$/)
    expect(jobIn(script)).toMatchObject(job)
    const apply = applyShapeScript({ ...job, shape: [], dials: [], graft: 'Golden Palace' })
    for (const text of [script, apply]) {
      // A broken template would otherwise only show in Daz.
      // oxlint-disable-next-line no-implied-eval -- parsed, never run
      expect(() => new Function(text)).not.toThrow()
      expect(text).toContain('function report(')
      expect(text.replace(/\/\/.*/g, '')).not.toContain('__DTH_')
    }
  })

  it('knows every geograft it can be asked for', () => {
    // The plan of the runtime file the apply script inlines names the grafts;
    // a rename there would leave the checkbox finding nothing, in Daz only.
    const context: { dthGenesisBuildPlan?: () => Array<{ genesis: string; figures: Array<{ graft?: { name: string; rel: Array<string> } }> }> } = {}
    runInNewContext(graftPicker, context)
    const g9 = context.dthGenesisBuildPlan!().find((p) => p.genesis === 'G9')!
    const names = g9.figures.flatMap((f) => (f.graft ? [f.graft.name] : []))
    expect(names).toEqual(expect.arrayContaining(Object.values(GENITALIA_GRAFT)))
    const apply = applyShapeScript({ runId: 'r', resultPath: '/r', scenePath: '', shape: [], dials: [], graft: 'Dicktator' })
    expect(apply).toContain('function dthResolveAsset(')
    expect(apply).toContain('"graft":"Dicktator"')
  })

  it('reads only a complete result of its own run', () => {
    const job = { runId: 'mine', resultPath: '/r', morphName: '', resetDials: [] }
    report(job, {})
    const text = files.get('/r')!
    const parse = (raw: string, runId: string) => parseRunResult(transferResultSchema, raw, runId)
    expect(parse(text, 'mine')?.stage).toBe('waiting')
    expect(parse(text, 'other')).toBeNull()
    expect(parse(text.slice(0, 40), 'mine')).toBeNull()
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
    expect((await shape()).transfers).toEqual([
      {
        at: expect.any(String),
        morphs: [MORPH],
        // Where the dial went, as the dialog planned it.
        resetDials: [
          { name: 'PBMLegsLength', label: 'Legs Length', value: 0.5, target: LEGS.target },
        ],
        proportionHeight: 0.235,
      },
    ])
    expect(jobIn(files.get('/appdata/shape-transfer.dsa')!).resetDials).toEqual(['PBMLegsLength'])
    // No choices of its own, so none are stored.
    expect((await shape()).transferChoices).toBeUndefined()
  })

  it('returns a cancelled conversion as failed and keeps the earlier transfer', async () => {
    files.set(REGISTRY, JSON.stringify([{ ...SHAPE, transfers: [EARLIER] }]))
    onLaunch = (job) => report(job, { stage: 'failed', error: 'No morph was created' })
    const { done } = transfer({ choices: { PBMWaistDepth: 'dial' } })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await done).error).toBe('No morph was created')
    expect(await shape()).toMatchObject({
      transfers: [EARLIER],
      transferChoices: { PBMWaistDepth: 'dial' },
    })
  })

  it('remembers one transfer per morph name, the latest first', async () => {
    const slim = { ...EARLIER, morphs: [{ ...MORPH, name: 'Slim Body' }] }
    files.set(REGISTRY, JSON.stringify([{ ...SHAPE, transfers: [slim, EARLIER] }]))
    onLaunch = (job) =>
      report(job, { stage: 'done', morphs: [{ ...MORPH, name: 'LARA Body' }], proportionHeight: 0.1 })
    const { done } = transfer({ morphName: 'LARA' })
    await vi.advanceTimersByTimeAsync(1000)
    await done
    const names = (await shape()).transfers?.map((t) => t.morphs[0].name)
    // "Lara Body" is the same file on Windows, so its record goes with it.
    expect(names).toEqual(['LARA Body', 'Slim Body'])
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

describe('applying a transfer', () => {
  const SCENE = '/games/Demo/Lara/Lara_Outfit.duf'
  const run = (extra: object = {}) => {
    const done = applyShape({
      data: {
        projectId: PROJECT,
        assetId: 'lara',
        transfer: 'Lara Body',
        scenePath: SCENE,
        ...extra,
      },
      signal: new AbortController().signal,
    })
    done.catch(() => {})
    return done
  }
  beforeEach(() => {
    files.set(REGISTRY, JSON.stringify([{ ...SHAPE, transfers: [EARLIER] }]))
    files.set(MORPH.file, 'morph')
    files.set(SCENE, 'scene')
  })

  it('sets the morph, the height and the dials Genesis 9 has', async () => {
    let started: unknown
    onLaunch = (job) => {
      started = job
      files.set(
        job.resultPath,
        JSON.stringify({
          runId: job.runId,
          stage: 'done',
          error: '',
          missingDials: [],
          otherShapes: [{ label: 'Strong', value: 0.5 }],
        }),
      )
    }
    const done = run()
    await vi.advanceTimersByTimeAsync(1000)
    expect((await done).otherShapes).toEqual([{ label: 'Strong', value: 0.5 }])
    expect(launches).toEqual([{ installFolder: '/daz6', scenePath: '/appdata/apply-shape.dsa' }])
    expect(started).toMatchObject({
      scenePath: SCENE,
      shape: [
        { name: 'Lara Body', value: 1 },
        { name: 'body_bs_ProportionHeight', value: 0.235 },
      ],
      dials: [{ name: 'body_bs_ProportionLegsLength', value: 0.415 }],
    })
  })

  it('needs no scene file for a fresh Genesis 9', async () => {
    let started: unknown
    onLaunch = (job) => {
      started = job
      files.set(
        job.resultPath,
        JSON.stringify({ runId: job.runId, stage: 'done', error: '', missingDials: [], otherShapes: [] }),
      )
    }
    files.delete(SCENE)
    const done = run({ scenePath: '' })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await done).stage).toBe('done')
    expect(started).toMatchObject({ scenePath: '' })
  })

  it('starts nothing without the scene, the morph or a closed Daz Studio', async () => {
    dazRunning = true
    await expect(run()).rejects.toThrow('Close Daz Studio first')
    dazRunning = false
    files.delete(MORPH.file)
    await expect(run()).rejects.toThrow('Lara Body.dsf is missing')
    files.set(MORPH.file, 'morph')
    await expect(run({ scenePath: '/gone.duf' })).rejects.toThrow('/gone.duf is missing')
    await expect(run({ transfer: 'Slim Body' })).rejects.toThrow('not in the project')
    expect(launches).toEqual([])
  })

  it('says so when Daz Studio is closed halfway', async () => {
    onLaunch = () => setTimeout(() => (dazRunning = false), 1500)
    const done = run()
    await vi.advanceTimersByTimeAsync(3000)
    await expect(done).rejects.toThrow('closed before the shape was on the figure')
  })

  it('adds up dials that go to the same Genesis 9 dial', () => {
    const resetDials = [
      { name: 'PBMAreolaeDiameter', label: 'Areolae Diameter', value: 1 },
      { name: 'Areola Size', label: 'Areola Size', value: 0.5 },
      { name: 'Nipples Apply', label: 'Nipples Apply', value: 1 },
    ]
    expect(dialValues(appliedDials({ resetDials }, 'female'))).toEqual([
      { name: 'body_bs_NipplesAreolaeDiameterFeminine', value: expect.closeTo(0.945) },
    ])
  })

  it('picks the dial of the figure’s gender and names what has no counterpart', () => {
    const resetDials = [
      { name: 'PBMAreolaeDiameter', label: 'Areolae Diameter', value: 1 },
      { name: 'PBMAreolaePerk', label: 'Areolae Perk', value: 1 },
      { name: 'constructor', label: 'Odd', value: 1 },
    ]
    const targets = (gender: 'female' | 'male') =>
      appliedDials({ resetDials }, gender).map((d) => d.target?.name ?? null)
    expect(targets('female')).toEqual([
      'body_bs_NipplesAreolaeDiameterFeminine',
      'body_bs_NipplesAreolaeDepthFeminine',
      null,
    ])
    expect(targets('male')).toEqual([
      'body_bs_NipplesAreolaeDiameterMasculine',
      null,
      null,
    ])
  })
})
