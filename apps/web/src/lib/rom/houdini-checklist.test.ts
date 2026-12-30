import { describe, expect, it } from 'vitest'

import {
  checklistFor,
  checklistSummary,
  planFixes,
  resolveChecklist,
  runFixes,
} from './houdini-checklist.ts'

import type { MaterialScanProject, MaterialUtilReport } from './api/native-types.ts'
import type { CheckKey, CheckOverrides, FixChain, FixStep } from './houdini-checklist.ts'

const CHAR = 'D:/proj/Kira'
const STALE = `${CHAR}/houdini/houdini-project`
const ROOTS = { exportRoot: `${CHAR}/houdini/daz-export`, finalExportDir: `${CHAR}/export` }
const TIMELINE = { start: 0, end: 981, known: true, abcStart: 0, abcEnd: 981, abcKnown: true }
const REFS = { collapsible: 0, foreign: 0, broken: [], hipRelative: [], missingTextures: [], rehomable: [] }
const TEX = 'e:/old/runtime/textures/x/y.jpg'

function scanned(over: Partial<MaterialScanProject> = {}): MaterialScanProject {
  return {
    hipPath: `${CHAR}/houdini/Kira.hiplc`,
    ok: true,
    error: '',
    nodes: [],
    job: CHAR,
    fps: 30,
    imports: [],
    exportSets: [],
    poseAssets: [],
    exportDirs: [],
    refs: REFS,
    prefill: { fillable: [], missing: [] },
    timeline: TIMELINE,
    dicktator: [],
    ...over,
  }
}

const list = (over: Partial<MaterialScanProject> = {}, overrides: CheckOverrides = {}) =>
  resolveChecklist(checklistFor(scanned(over), CHAR, ROOTS), overrides)
const ticked = (over: Partial<MaterialScanProject> = {}, overrides: CheckOverrides = {}) =>
  list(over, overrides)
    .filter((item) => item.checked)
    .map((item) => item.key)
const row = (key: CheckKey, over: Partial<MaterialScanProject> = {}, overrides: CheckOverrides = {}) =>
  list(over, overrides).find((item) => item.key === key)

describe('the checklist', () => {
  it('ticks nothing on a healthy project, and offers every row', () => {
    expect(ticked()).toEqual([])
    expect(list().map((item) => item.key)).toEqual([
      'refresh',
      'job',
      'fps',
      'range',
      'paths',
      'imports',
      'textures',
      'network',
      'csv',
      'wiring',
    ])
    expect(list().every((item) => item.blocked === '')).toBe(true)
    expect(checklistSummary(list())).toBe('Nothing to fix — every check already passes.')
  })

  it('ticks each failing check on its own', () => {
    const cases: Array<[CheckKey, Partial<MaterialScanProject>]> = [
      ['job', { job: STALE }],
      ['fps', { fps: 24 }],
      ['range', { timeline: { ...TIMELINE, start: 1, end: 240 } }],
      ['dicktator', { dicktator: [{ label: '/n export_gen_pose_asset_animation', from: 'off', to: 'on' }] }],
      ['paths', { refs: { ...REFS, collapsible: 2 } }],
      ['paths', { refs: { ...REFS, hipRelative: ['/n file'] } }],
      ['paths', { refs: { ...REFS, rehomable: [TEX] } }],
      ['imports', { refs: { ...REFS, broken: ['/n import_character_dtu_file'] } }],
      ['textures', { refs: { ...REFS, missingTextures: [TEX], rehomable: [TEX] } }],
      ['network', { prefill: { fillable: ['/n export_directory'], missing: [] } }],
      ['csv', { prefill: { fillable: ['/n pose_asset_csv_file_path'], missing: [] } }],
      ['wiring', { exportDirs: ['d:/elsewhere'] }],
    ]
    for (const [key, over] of cases) expect(ticked(over)).toEqual([key])
  })

  it('lets the user tick a passing check and untick a failing one', () => {
    expect(ticked({ fps: 24 }, { fps: false, paths: true, wiring: true })).toEqual(['paths', 'wiring'])
  })

  it('leaves a texture found nowhere unticked but selectable', () => {
    const over = { refs: { ...REFS, missingTextures: [TEX] } }
    expect(ticked(over)).toEqual([])
    expect(ticked(over, { textures: true })).toEqual(['textures'])
    expect(checklistSummary(list(over))).toContain('1 check needs your attention')
  })

  it('never offers a value nobody read', () => {
    expect(row('fps', { fps: 0 }, { fps: true })?.checked).toBe(false)
    expect(ticked({ job: '', fps: 24 })).toEqual(['fps'])
    expect(row('network', { job: '' })?.blocked).toContain('readable $JOB')
    expect(list({ ok: false })).toEqual([])
  })

  it('holds the path checks back while a stale $JOB is unticked', () => {
    const over = { job: STALE, prefill: { fillable: ['/n export_directory'], missing: [] } }
    expect(ticked(over)).toEqual(['job', 'network'])
    expect(ticked(over, { job: false })).toEqual([])
    expect(row('network', over, { job: false })?.blocked).toContain('Select Project folder')
  })

  it('includes foreign paths seen under a stale $JOB', () => {
    // Measured: 2 foreign before the $JOB repair were 2 collapsible after it.
    expect(ticked({ job: STALE, refs: { ...REFS, foreign: 2 } })).toEqual(['job', 'paths'])
    expect(ticked({ refs: { ...REFS, foreign: 2 } })).toEqual([])
  })

  it('counts the failing checks', () => {
    expect(checklistSummary(list({ fps: 24 }))).toBe('1 of 9 checks needs fixing')
    expect(checklistSummary(list({ fps: 24, job: STALE }))).toBe('2 of 9 checks need fixing')
  })
})

function report(over: Partial<MaterialUtilReport>): MaterialUtilReport {
  return {
    defaults: [],
    repath: [],
    prefill: [],
    rewire: [],
    refresh: [],
    ...over,
  } as unknown as MaterialUtilReport
}
const entries = (action: string, ok = true, backupPath = '') =>
  report({ [action]: [{ hipPath: 'a.hip', ok, backupPath, changedJob: true }] })
const steps = (...actions: Array<FixStep['action']>): Array<FixStep> =>
  actions.map((action) => ({ action, items: [] }))

describe('a Fix issues run', () => {
  it('groups the ticked rows into steps in run order', () => {
    const plan = planFixes(
      list({ job: STALE, fps: 24, exportDirs: ['d:/x'], refs: { ...REFS, collapsible: 1 } }),
    )
    expect(plan.map((step) => [step.action, step.items.map((item) => item.key)])).toEqual([
      ['defaults', ['job', 'fps']],
      ['repath', ['paths']],
      ['rewire', ['wiring']],
    ])
  })

  it('keeps the backup of the first write', async () => {
    const seen: Array<boolean> = []
    const run = await runFixes(
      steps('refresh', 'defaults', 'repath', 'prefill'),
      false,
      async (step, chain) => {
        seen.push(chain.keepBackup)
        return entries(step.action, true, step.action === 'defaults' ? '' : 'bak')
      },
      () => {},
    )
    expect(seen).toEqual([false, false, false, true])
    expect(run.backup).toEqual({ hipPath: 'a.hip', backupPath: 'bak' })
  })

  it('stops at the first failure', async () => {
    const run = await runFixes(
      steps('defaults', 'repath', 'prefill', 'rewire'),
      false,
      async (step) => {
        if (step.action === 'repath') throw new Error('boom')
        return entries(step.action, true, 'bak')
      },
      () => {},
    )
    expect(run.steps.map((step) => step.state)).toEqual(['done', 'failed', 'skipped', 'skipped'])
    expect(run.steps[1].error).toBe('boom')
    expect(run.backup?.backupPath).toBe('bak')
  })

  it('previews later steps against the $JOB a dry run would write', async () => {
    const seen: Array<FixChain> = []
    await runFixes(
      steps('defaults', 'repath'),
      true,
      async (step, chain) => {
        seen.push(chain)
        return entries(step.action)
      },
      () => {},
    )
    expect(seen.map((chain) => chain.assumeJob)).toEqual([false, true])
  })
})
