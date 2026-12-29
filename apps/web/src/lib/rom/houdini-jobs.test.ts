import { describe, expect, it } from 'vitest'

import { characterSchema } from '@dth/rom'

import {
  buildHoudiniJob,
  buildHoudiniPrefill,
  exportSetDeath,
  houdiniResultSummary,
  houdiniRunFilesToClear,
  houdiniDeathReason,
  houdiniRunLooksDead,
  houdiniConsoleFailure,
  houdiniConsoleWorthReading,
  houdiniRunStateFrom,
  parseHoudiniResult,
  sceneDthPath,
} from './houdini-jobs.ts'

import type { Character } from '@dth/rom'

/** A character with two linked scenes in the standard subfolder layout. */
function kira(over: Partial<Character> = {}): Character {
  return characterSchema.parse({
    id: 'c1',
    name: 'Kira',
    genesis: 'G9',
    gender: 'female',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    exportPath: 'X:\\p\\Kira\\houdini\\daz-export',
    scenePath: 'X:\\p\\Kira\\daz3d\\primary\\Kira.duf',
    extraScenes: ['X:\\p\\Kira\\daz3d\\summertide\\KiraSummertide.duf'],
    ...over,
  })
}

const ROOT = 'X:/p/Kira/daz3d'
const PRIMARY = 'x:/p/kira/daz3d/primary/kira.duf'
const EXTRA = 'x:/p/kira/daz3d/summertide/kirasummertide.duf'

describe('sceneDthPath — the match key handed to Houdini', () => {
  it('is <exportPath>/<scene folder>/<export name>.dth, primary keeping the bare name', () => {
    expect(sceneDthPath(kira(), PRIMARY, ROOT)).toBe(
      'X:/p/Kira/houdini/daz-export/primary/Kira.dth',
    )
    // An extra scene carries its subfolder in the name, exactly like the files
    // the exporter writes beside it.
    expect(sceneDthPath(kira(), EXTRA, ROOT)).toBe(
      'X:/p/Kira/houdini/daz-export/summertide/Kira_Summertide.dth',
    )
  })

  it('WITHOUT the scenes root a subfoldered scene falls back to its file stem', () => {
    // Not a nicety — measured 2026-08-12. A scene inside `daz3d/primary/`
    // exports to `daz-export/primary/`, and deriving that "primary" needs the
    // scenes ROOT (which needs the project's dazSubdir, i.e. resolution only
    // the api layer can do). Called without it, the folder falls back to the
    // scene's file stem, so the path names a folder no export ever wrote —
    // which is exactly how the DTH Export panel's scene→project matching
    // silently matched nothing until `fetchSceneDthPaths` resolved it there.
    expect(sceneDthPath(kira(), PRIMARY)).toBe('X:/p/Kira/houdini/daz-export/Kira/Kira.dth')
    expect(sceneDthPath(kira(), PRIMARY)).not.toBe(sceneDthPath(kira(), PRIMARY, ROOT))
  })

  it('resolves a RAW stored scene path, not only a normalized key', () => {
    // The regression that made "Export too" fail on every real run: the folder
    // map is keyed lowercase, but the export panel passes the character's
    // stored paths verbatim — and every Windows path has a capital in it, so
    // the lookup missed, the job came out with zero scenes, and the run died on
    // "none of these scenes has an export path".
    expect(sceneDthPath(kira(), 'X:\\p\\Kira\\daz3d\\primary\\Kira.duf', ROOT)).toBe(
      'X:/p/Kira/houdini/daz-export/primary/Kira.dth',
    )
  })

  it('is empty without an export directory — nothing could have been imported', () => {
    expect(sceneDthPath(kira({ exportPath: '' }), PRIMARY, ROOT)).toBe('')
  })

  it('is empty for a scene the character does not link', () => {
    expect(sceneDthPath(kira(), 'x:/p/kira/daz3d/other/Other.duf', ROOT)).toBe('')
  })
})

describe('buildHoudiniJob', () => {
  it('carries one entry per selected scene, labelled by the scene file', () => {
    const job = buildHoudiniJob(kira(), [PRIMARY, EXTRA], {
      resultPath: 'X:\\p\\Kira\\.dth_houdini_result.json',
      exportDirectory: 'X:\\unreal\\Kira',
      scenesRootAbs: ROOT,
    })
    expect(job.scenes).toEqual([
      { dth: 'X:/p/Kira/houdini/daz-export/primary/Kira.dth', label: 'Kira' },
      { dth: 'X:/p/Kira/houdini/daz-export/summertide/Kira_Summertide.dth', label: 'KiraSummertide' },
    ])
    // Paths travel forward-slashed — Houdini's own convention, and what the
    // node parms hold.
    expect(job.resultPath).toBe('X:/p/Kira/.dth_houdini_result.json')
    expect(job.exportDirectory).toBe('X:/unreal/Kira')
  })

  it('accepts the raw stored paths the export panel actually passes', () => {
    const job = buildHoudiniJob(
      kira(),
      ['X:\\p\\Kira\\daz3d\\primary\\Kira.duf', 'X:\\p\\Kira\\daz3d\\summertide\\KiraSummertide.duf'],
      { resultPath: 'r.json', scenesRootAbs: ROOT },
    )
    expect(job.scenes).toEqual([
      { dth: 'X:/p/Kira/houdini/daz-export/primary/Kira.dth', label: 'Kira' },
      { dth: 'X:/p/Kira/houdini/daz-export/summertide/Kira_Summertide.dth', label: 'KiraSummertide' },
    ])
  })

  it('drops scenes with no resolvable .dth instead of sending unmatchable rows', () => {
    const job = buildHoudiniJob(kira({ exportPath: '' }), [PRIMARY, EXTRA], {
      resultPath: 'r.json',
    })
    expect(job.scenes).toEqual([])
  })

  it('dedupes two scenes that would resolve to the same file', () => {
    const job = buildHoudiniJob(kira(), [PRIMARY, PRIMARY], { resultPath: 'r.json' })
    expect(job.scenes).toHaveLength(1)
  })

  it('carries the interrupt flag 456.py probes between nodes', () => {
    const job = buildHoudiniJob(kira(), [PRIMARY], {
      resultPath: 'r.json',
      cancelPath: 'X:\\p\\.dcsmeta\\characters\\Kira\\.dth_export_cancel',
    })
    // Forward-slashed like every other path in the job — 456.py stats it as-is.
    expect(job.cancelPath).toBe('X:/p/.dcsmeta/characters/Kira/.dth_export_cancel')
    // Omitted = this run cannot be interrupted; '' is what 456.py reads as
    // "never probe" (a bare `if not cancel_path`).
    expect(buildHoudiniJob(kira(), [PRIMARY], { resultPath: 'r.json' }).cancelPath).toBe('')
  })

  it('prefill: primary-scene paths ride the $JOB prefix, export directory keeps its slash', () => {
    const prefill = buildHoudiniPrefill(kira(), {
      hipRefPrefix: '$JOB/houdini/daz-export',
      scenesRootAbs: ROOT,
      finalExportDir: '$JOB/export',
    })
    expect(prefill).toEqual({
      characterName: 'Kira',
      // G9 with no explicit preset pick assumes the DTH-recommended DQS —
      // which the Import node's menu spells 'dualquat'.
      skinning: 'dualquat',
      csv: '$JOB/houdini/daz-export/primary/Kira_pose_asset.csv',
      dth: '$JOB/houdini/daz-export/primary/Kira.dth',
      fbx: '$JOB/houdini/daz-export/primary/Kira.fbx',
      abc: '$JOB/houdini/daz-export/primary/Kira.abc',
      romFbx: '$JOB/houdini/daz-export/primary/Kira_experimental_rom.fbx',
      // Houdini WRITES here, so it is the character's own export/ folder — NOT
      // the daz-export the imports above read. The HDA concatenates
      // export_directory + character_name, so the trailing slash is
      // load-bearing (456.py's measured facts).
      exportDirectory: '$JOB/export/',
      // Dicktator's, so nothing for a female character.
      genPrefix: '',
      genFromAnimationFrame: false,
      exportGenPoseAnimation: false,
    })
  })

  it('prefill: a Dicktator character gets the node values the CSV cannot carry', () => {
    const dicktator = (presetAssets: Array<string>, over: Partial<Character> = {}) => {
      const male = kira({ gender: 'male', ...over })
      male.sections.GEN = { ...male.sections.GEN, enabled: true, mode: 'preset', presetAssets }
      const { genPrefix, genFromAnimationFrame, exportGenPoseAnimation } = buildHoudiniPrefill(
        male,
        { hipRefPrefix: '' },
      )
      return [genPrefix, genFromAnimationFrame, exportGenPoseAnimation]
    }
    expect(dicktator([])).toEqual(['dk9', true, true])
    // The first two are node-wide and would reach Golden Palace's poses.
    expect(dicktator(['Dicktator', 'Golden Palace'])).toEqual(['', false, true])
    expect(dicktator([], { genesis: 'G8.1' })).toEqual(['', false, false])
  })

  it('prefill: an empty prefix (absolute style) uses the folders verbatim', () => {
    const prefill = buildHoudiniPrefill(kira(), {
      hipRefPrefix: '',
      scenesRootAbs: ROOT,
      finalExportDir: 'X:/p/Kira/export',
    })
    expect(prefill.dth).toBe('X:/p/Kira/houdini/daz-export/primary/Kira.dth')
    expect(prefill.exportDirectory).toBe('X:/p/Kira/export/')
  })

  it('prefill: the chosen scene decides which export set the imports point at', () => {
    // The Generate dialog's scene picker. Every scene exports into its own
    // subfolder under a name carrying that scene, so this is the whole
    // difference between a project wired to the outfit and one wired to the
    // primary — five paths, and no way to fix it but by hand.
    const prefill = buildHoudiniPrefill(kira(), {
      hipRefPrefix: '$JOB/houdini/daz-export',
      scenesRootAbs: ROOT,
      // The RAW stored value, backslashes and all — the dialog passes whatever
      // `extraScenes` holds, and matching normalizes separators + case itself.
      scenePath: 'X:\\p\\Kira\\daz3d\\summertide\\KiraSummertide.duf',
      finalExportDir: '$JOB/export',
    })
    expect(prefill.dth).toBe('$JOB/houdini/daz-export/summertide/Kira_Summertide.dth')
    expect(prefill.csv).toBe(
      '$JOB/houdini/daz-export/summertide/Kira_Summertide_pose_asset.csv',
    )
    // One export folder per CHARACTER, not per scene — Houdini's output for
    // every variant collects in the same place.
    expect(prefill.exportDirectory).toBe('$JOB/export/')
  })

  it('prefill: a scene this character does not link falls back to the primary', () => {
    // Never silently wire a path from a scene the character has nothing to do
    // with: a stale pick (the scene was unlinked meanwhile) must degrade to the
    // one scene every character has.
    const prefill = buildHoudiniPrefill(kira(), {
      hipRefPrefix: '$JOB/houdini/daz-export',
      scenesRootAbs: ROOT,
      scenePath: 'X:/somewhere/else/Foreign.duf',
      finalExportDir: '$JOB/export',
    })
    expect(prefill.dth).toBe('$JOB/houdini/daz-export/primary/Kira.dth')
  })

  it('prefill: no export directory still fills name + skinning, paths stay empty', () => {
    const prefill = buildHoudiniPrefill(kira({ exportPath: '' }), {
      hipRefPrefix: '$JOB/houdini/daz-export',
      scenesRootAbs: ROOT,
    })
    expect(prefill.characterName).toBe('Kira')
    expect(prefill.skinning).toBe('dualquat')
    expect(prefill.csv).toBe('')
    expect(prefill.exportDirectory).toBe('')
  })

  it('prefill: a Linear-only generation maps to the linear menu token', () => {
    // G8 ships no DQS ROM, so the auto-selected skinning is Linear.
    const prefill = buildHoudiniPrefill(kira({ genesis: 'G8' }), {
      hipRefPrefix: '$JOB/houdini/daz-export',
      scenesRootAbs: ROOT,
    })
    expect(prefill.skinning).toBe('linear')
  })

  it('carries closeWhenDone when asked, and defaults it to false', () => {
    // The DTH Export flow always sets it — its Houdini instance exists to
    // carry the batch, and 456.py closes it again after the final result.
    const closing = buildHoudiniJob(kira(), [PRIMARY], {
      resultPath: 'r.json',
      scenesRootAbs: ROOT,
      closeWhenDone: true,
    })
    expect(closing.closeWhenDone).toBe(true)
    const plain = buildHoudiniJob(kira(), [PRIMARY], { resultPath: 'r.json', scenesRootAbs: ROOT })
    expect(plain.closeWhenDone).toBe(false)
  })
})

describe('parseHoudiniResult — read while it is being written', () => {
  it('fills defaults for a partially written report', () => {
    const result = parseHoudiniResult('{"state":"running","total":2}')
    expect(result?.state).toBe('running')
    expect(result?.nodes).toEqual([])
    expect(result?.done).toBe(0)
  })

  it('returns null on a torn read rather than reporting a failed run', () => {
    expect(parseHoudiniResult('{"state":"run')).toBeNull()
  })

  it('keeps the HDA problems that the auto-answered dialog would have hidden', () => {
    const result = parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        total: 1,
        done: 1,
        nodes: [
          {
            node: '/obj/DazToHue/DazToHueExport',
            status: 'ok',
            problems: ['Missing pose asset for JCM'],
          },
        ],
      }),
    )
    expect(result?.nodes[0].problems).toEqual(['Missing pose asset for JCM'])
  })
})

describe('houdiniResultSummary', () => {
  const make = (statuses: Array<'ok' | 'skipped' | 'failed'>) =>
    houdiniResultSchemaResult(statuses)

  function houdiniResultSchemaResult(statuses: Array<'ok' | 'skipped' | 'failed'>) {
    return parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        nodes: statuses.map((status, i) => ({ node: `/obj/n${i}`, status })),
      }),
    )!
  }

  it('counts each outcome, omitting the empty ones', () => {
    expect(houdiniResultSummary(make(['ok', 'ok']))).toBe('2 exported')
    expect(houdiniResultSummary(make(['ok', 'skipped', 'failed']))).toBe(
      '1 exported, 1 skipped, 1 failed',
    )
    expect(houdiniResultSummary(make([]))).toBe('')
  })
})

describe('houdiniRunStateFrom', () => {
  const result = (over: Record<string, unknown>) =>
    parseHoudiniResult(JSON.stringify({ state: 'running', total: 3, done: 1, ...over }))!

  it('waits while Houdini is still opening the project (no result file yet)', () => {
    // 456.py only runs AFTER the scene finishes loading — on a big project that
    // is a long silence, and it is not a failure.
    expect(houdiniRunStateFrom(null, true)).toEqual({ state: 'starting' })
  })

  it('calls it dead when there is no Houdini left to write the file', () => {
    expect(houdiniRunStateFrom(null, false)).toEqual({ state: 'dead' })
  })

  it('carries WHY it died when the console log says so', () => {
    // The exact log a real failed run left behind (2026-08-12): the studio had
    // written the answer to disk and still reported only "no longer running".
    expect(
      houdiniRunStateFrom(
        null,
        false,
        'No licenses could be found to run this application.\n\tPlease check for a valid license server host\n',
      ),
    ).toEqual({ state: 'dead', reason: 'Houdini could not get a license' })
  })

  it('carries the reason for a run that died MID-node too', () => {
    // The other dead path: a result file stuck at "running" with no Houdini
    // behind it. Same console log, same answer owed.
    expect(houdiniRunStateFrom(result({}), false, 'No licenses could be found.')).toEqual({
      state: 'dead',
      reason: 'Houdini could not get a license',
    })
  })

  it('stays a bare dead when the log is empty or unreadable', () => {
    expect(houdiniRunStateFrom(null, false, '')).toEqual({ state: 'dead' })
    expect(houdiniRunStateFrom(null, false, '   \n\n')).toEqual({ state: 'dead' })
  })

  it('reports node progress while the run works', () => {
    expect(houdiniRunStateFrom(result({}), true)).toEqual({
      state: 'running',
      done: 1,
      total: 3,
      networks: [],
    })
  })

  it('names EVERY network up front, from the run’s own targets', () => {
    // A `.hip` with two DazToHue networks: the run collects both before it
    // exports either, so the studio can name both cards immediately. The box
    // title is what the user called the network — the nodes are just
    // `DazToHueExport`, `…1` — so it wins over the studio's scene name.
    const state = houdiniRunStateFrom(
      result({
        total: 2,
        done: 1,
        targets: [
          { node: '/obj/DazToHue/DazToHueExport', scene: 'KiraDefault', box: 'LaraClassic' },
          { node: '/obj/DazToHue/DazToHueExport1', scene: 'KiraYoga', box: '' },
        ],
        nodes: [{ node: '/obj/DazToHue/DazToHueExport', scene: 'KiraDefault', status: 'ok' }],
      }),
      true,
    )
    expect(state).toMatchObject({
      networks: [
        { label: 'LaraClassic', status: 'ok' },
        // No box title: the scene name is the next best thing the run knows.
        { label: 'KiraYoga', status: 'waiting' },
      ],
    })
  })

  it('names the networks it has finished — one task card each', () => {
    // A `.hip` can hold several DazToHue networks, and the run is the only
    // thing that knows how many: the count comes from `total`, the NAMES from
    // the nodes as they land. The scene the network imports is what a human
    // recognises; a node the scan cannot attribute falls back to its path.
    const state = houdiniRunStateFrom(
      result({
        nodes: [
          { node: '/obj/DazToHue1/export', scene: 'LaraClassic', status: 'ok' },
          { node: '/obj/DazToHue2/export', scene: '', status: 'skipped' },
        ],
      }),
      true,
    )
    expect(state).toMatchObject({
      networks: [
        { label: 'LaraClassic', status: 'ok' },
        { label: '/obj/DazToHue2/export', status: 'skipped' },
      ],
    })
  })

  it('carries the live mid-node activity — only when it has something to say', () => {
    // 456.py streams the HDA's own output (stdout/status bar) into the result
    // while a node's synchronous do_export runs — the studio's only window
    // into the minutes-long call.
    const withActivity = result({
      activity: {
        node: '/obj/DazToHue1/export',
        scene: 'KiraDefault',
        dth: 'X:/p/Kira/houdini/daz-export/primary/Kira.dth',
        lines: ['Baking textures…', 'Exporting FBX…'],
        startedAtMs: 100,
        updatedAtMs: 123,
      },
    })
    expect(houdiniRunStateFrom(withActivity, true)).toEqual({
      state: 'running',
      done: 1,
      total: 3,
      networks: [],
      activity: {
        node: '/obj/DazToHue1/export',
        scene: 'KiraDefault',
        dth: 'X:/p/Kira/houdini/daz-export/primary/Kira.dth',
        lines: ['Baking textures…', 'Exporting FBX…'],
        startedAtMs: 100,
        updatedAtMs: 123,
      },
    })
    // An EMPTY channel is dropped — the UI must not clear its last-activity
    // line between nodes for nothing.
    const emptyActivity = result({ activity: { node: '/obj/x', scene: '', lines: [] } })
    expect(houdiniRunStateFrom(emptyActivity, true)).toEqual({
      state: 'running',
      done: 1,
      total: 3,
      networks: [],
    })
  })

  it('keeps a node’s captured log tail on its report entry', () => {
    const done = parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        total: 1,
        done: 1,
        nodes: [{ node: '/obj/a', status: 'ok', log: ['line one', 'line two'] }],
      }),
    )!
    expect(done.nodes[0].log).toEqual(['line one', 'line two'])
  })

  it('calls a half-finished run dead once Houdini exits — the poll must not spin', () => {
    // The user closed the window (or it crashed) mid-batch: the result file
    // stays at "running" forever, so liveness is the only way out.
    expect(houdiniRunStateFrom(result({}), false)).toEqual({ state: 'dead' })
  })

  it('summarises a finished run', () => {
    const done = parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        total: 3,
        done: 3,
        nodes: [
          { node: '/obj/a', status: 'ok' },
          { node: '/obj/b', status: 'ok' },
          { node: '/obj/c', status: 'skipped' },
        ],
      }),
    )!
    expect(houdiniRunStateFrom(done, true)).toEqual({
      state: 'finished',
      ok: 2,
      skipped: 1,
      failed: 0,
      summary: '2 exported, 1 skipped',
      error: '',
      cancelled: false,
      problems: [],
      // The finished state keeps the per-network list with every status FINAL
      // — the task cards' only accurate source at exactly the moment the
      // running state (their previous one) disappears. Counts alone can say
      // "2 ok, 1 skipped" but not WHICH, and the last running-state poll
      // almost always misses the closing node's entry.
      networks: [
        { label: '/obj/a', status: 'ok' },
        { label: '/obj/b', status: 'ok' },
        { label: '/obj/c', status: 'skipped' },
      ],
    })
  })

  it('reports an INTERRUPTED run as interrupted, not as a short batch', () => {
    // What 456.py writes when the flag was there: the node it was on finished,
    // the ones behind it are still listed (as skipped, with the reason), and
    // `cancelled` is what stops the studio reading "1 exported, 2 skipped" as
    // a batch that simply had little to do.
    const stopped = parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        total: 3,
        done: 3,
        cancelled: true,
        nodes: [
          { node: '/obj/a', status: 'ok' },
          { node: '/obj/b', status: 'skipped', error: 'the export was interrupted' },
          { node: '/obj/c', status: 'skipped', error: 'the export was interrupted' },
        ],
      }),
    )!
    const state = houdiniRunStateFrom(stopped, true)
    expect(state).toMatchObject({ state: 'finished', ok: 1, skipped: 2, cancelled: true })
    // The unreached networks come back `skipped` — reported by 456.py with the
    // interrupt as the reason — NOT `waiting`. The memo side is what keeps
    // them looking unstarted (see houdiniNetworkMemoAtFinish).
    expect(state).toMatchObject({
      networks: [
        { label: '/obj/a', status: 'ok' },
        { label: '/obj/b', status: 'skipped' },
        { label: '/obj/c', status: 'skipped' },
      ],
    })
    // An older 456.py writes no field at all — that is a normal finish.
    expect(houdiniRunStateFrom(parseHoudiniResult('{"state":"done"}'), true)).toMatchObject({
      cancelled: false,
    })
  })

  it('carries the auto-answered HDA problems out, labelled by scene', () => {
    // 456.py answers the HDA's "Continue anyway?" with Yes, so the run state is
    // the ONLY place those warnings can still be seen — the result file that
    // held them is deleted the moment the run is reported.
    const done = parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        nodes: [
          {
            node: '/obj/DazToHue1/export',
            scene: 'Kira',
            status: 'ok',
            problems: ['No pose asset CSV found', 'Bone scale reference missing'],
          },
          // No scene label (a network the job matched by path only) — the node
          // path stands in, never an unlabelled bare problem string.
          { node: '/obj/DazToHue2/export', status: 'ok', problems: ['Missing groom'] },
        ],
      }),
    )!
    expect(houdiniRunStateFrom(done, true)).toMatchObject({
      problems: [
        'Kira: No pose asset CSV found',
        'Kira: Bone scale reference missing',
        '/obj/DazToHue2/export: Missing groom',
      ],
    })
  })

  it('finishes (not dies) when Houdini has already been closed after a done run', () => {
    // The export ended, the user quit Houdini, and only then does the poll come
    // round: the outcome is still a real outcome and must be reported.
    const done = parseHoudiniResult(
      JSON.stringify({ state: 'done', nodes: [{ node: '/obj/a', status: 'ok' }] }),
    )!
    expect(houdiniRunStateFrom(done, false).state).toBe('finished')
  })

  it('carries the run-level error of a failed run', () => {
    const failed = parseHoudiniResult(
      JSON.stringify({ state: 'failed', error: 'Traceback (most recent call last)…', nodes: [] }),
    )!
    expect(houdiniRunStateFrom(failed, true)).toMatchObject({
      state: 'finished',
      summary: '',
      error: 'Traceback (most recent call last)…',
    })
  })

  it('never reports a failed run without something to show', () => {
    const failed = parseHoudiniResult(JSON.stringify({ state: 'failed', nodes: [] }))!
    expect(houdiniRunStateFrom(failed, true)).toMatchObject({
      state: 'finished',
      error: 'the run failed in Houdini',
    })
  })
})

describe('houdiniDeathReason — the console log is the only witness', () => {
  it('recognises the licensing failure in any of its spellings', () => {
    expect(houdiniDeathReason('No licenses could be found to run this application.')).toBe(
      'Houdini could not get a license',
    )
    expect(houdiniDeathReason('Error: no license available for hython')).toBe(
      'Houdini could not get a license',
    )
    expect(houdiniDeathReason('Please check for a valid license server host')).toBe(
      'Houdini could not get a license',
    )
  })

  it('reads licensing out of the TAIL, not the whole file', () => {
    // The log is the FULL console, cook chatter included. A run that mentioned
    // a license server on its way UP and then crashed an hour later did not
    // die of licensing — relabelling it as such is the confident wrong summary
    // this whole function exists to avoid.
    const long = [
      'Using license server host dazrig-lic',
      ...Array.from({ length: 60 }, (_, i) => `[${i}] cooking /obj/DazToHue/export${i}`),
      'Error: the geometry could not be written',
    ].join('\n')
    expect(houdiniDeathReason(long)).toBe('Error: the geometry could not be written')
  })

  it("falls back to the log's last ERROR line — a raw line beats a wrong summary", () => {
    expect(houdiniDeathReason('loading scene\ncooking\nSegmentation fault')).toBe(
      'Segmentation fault',
    )
    // Newest wins: an early error the run survived is not what killed it.
    expect(
      houdiniDeathReason('Error: first complaint\ncooking\nFatal: out of memory\ncleaning up'),
    ).toBe('Fatal: out of memory')
  })

  it('says NOTHING rather than quote a progress line as the cause of death', () => {
    // A long run that ended on cook chatter: the studio genuinely cannot tell,
    // and "did not finish — [42] cooking /obj/…" would read as a diagnosis.
    const chatter = Array.from({ length: 40 }, (_, i) => `[${i}] cooking /obj/x${i}`).join('\n')
    expect(houdiniDeathReason(chatter)).toBe('')
  })

  it('names the last step instead of a stale warning the run outlived', () => {
    // The measured 2026-08-21 log, verbatim shape: a benign HDA load warning
    // (error-shaped — "error binding handle"), then ten lines of real progress,
    // then silence. The old rule quoted the warning as the cause of death; the
    // run demonstrably survived it, and the honest answer is where it stopped.
    const log = [
      'DTH Character Studio: loading D:/x/LaraCroft_G81.hiplc (headless)',
      "oplib:/Sop/DazToHuePoseAsset?Sop/DazToHuePoseAsset Warning(11): error binding handle sidefx_hud_button because it doesn't exist.",
      'DTH Character Studio: 2 export node(s) match the selected scenes',
      'DazToHue: export started',
      'DazToHue: baking material textures',
      'DazToHue: exporting animation curves',
    ].join('\n')
    expect(houdiniDeathReason(log)).toBe(
      'Houdini exited during "DazToHue: exporting animation curves"',
    )
  })

  it('appends the exit code when the spawn recorded one — hex for a Windows crash status', () => {
    const log = 'DazToHue: export started\nDazToHue: exporting animation curves'
    expect(houdiniDeathReason(log, -1073741819)).toBe(
      'Houdini exited during "DazToHue: exporting animation curves" (hython exit code -1073741819 / 0xC0000005)',
    )
    expect(houdiniDeathReason(log, 1)).toBe(
      'Houdini exited during "DazToHue: exporting animation curves" (hython exit code 1)',
    )
    // Code 0 proves nothing about the cause — a clean-looking exit that still
    // never finished must not wear a "(exit code 0)" that reads like a verdict.
    expect(houdiniDeathReason(log, 0)).toBe(
      'Houdini exited during "DazToHue: exporting animation curves"',
    )
  })

  it('still quotes an error that came AFTER the last step — that one did kill the run', () => {
    const log = [
      'DazToHue: export started',
      'DazToHue: exporting animation curves',
      'Fatal: out of memory',
    ].join('\n')
    expect(houdiniDeathReason(log)).toBe('Fatal: out of memory')
  })

  it('caps a long step line like it caps a long error line — both end in a toast', () => {
    // The step lines carry absolute paths ("loading D:/…/x.hiplc (headless)"),
    // so the branch that quotes them needs the same 160-char cap the error
    // branch has always had.
    const step = `DTH Character Studio: loading ${'D:/very/long/project/path'.repeat(12)}/Kira.hiplc (headless)`
    const reason = houdiniDeathReason(`DazToHue: export started
${step}`)
    expect(reason.length).toBeLessThanOrEqual('Houdini exited during ""'.length + 160)
    expect(reason).toContain('…')
  })

  it('falls back to the exit code alone when the log has nothing quotable', () => {
    const chatter = Array.from({ length: 40 }, (_, i) => `[${i}] cooking /obj/x${i}`).join('\n')
    expect(houdiniDeathReason(chatter, 139)).toBe('Houdini exited (hython exit code 139)')
    expect(houdiniDeathReason(chatter)).toBe('')
  })

  it('quotes the last line of a log too short to say anything else', () => {
    // hython that died on startup: the whole file IS the failure, even when no
    // keyword matches. This is the shape the measured licensing log had.
    expect(houdiniDeathReason('mantra: unknown option --batch')).toBe(
      'mantra: unknown option --batch',
    )
  })

  it('truncates a runaway line instead of pasting it into a toast', () => {
    const reason = houdiniDeathReason('x'.repeat(500))
    expect(reason).toHaveLength(160)
    expect(reason.endsWith('…')).toBe(true)
  })

  it('says nothing when the log says nothing', () => {
    expect(houdiniDeathReason('')).toBe('')
    expect(houdiniDeathReason('\n \r\n')).toBe('')
  })
})

describe('exportSetDeath — the disk is the one witness the crash cannot fake', () => {
  // The measured 2026-08-21 corpse, name for name: the sweep's backups still
  // in place, the 0-byte manifest, the truncated abc — beside the previous
  // run's survivors.
  const corpse = [
    'LaraCroft_G81.abc',
    'LaraCroft_G81.abc.dthprev',
    'LaraCroft_G81.dth',
    'LaraCroft_G81.dth.dthprev',
    'LaraCroft_G81.fbx.dthprev',
    'LaraCroft_G81.log',
    'LaraCroft_G81_Hair_Victoria8Eyebrows_grooms.abc.dthprev',
    'LaraCroft_G81_pose_asset.csv.dthprev',
  ]

  it('judges the measured crash corpse dead — the 0-byte manifest is the verdict', () => {
    const verdict = exportSetDeath(corpse, 'LaraCroft_G81.dth', 0)
    expect(verdict.dead).toContain('0 bytes')
    // The backups are reported too, but they are not what makes it dead.
    expect(verdict.warning).toContain('.dthprev')
  })

  it('a LANDED export with leftover backups is not a failure — it is a warning', () => {
    // Measured 2026-08-21, live: the runtime's finish step failed to purge, so
    // a successful export (full-size abc, 607 KB .dth, "doExport finished")
    // sat beside its own backups — and the guard failed the scene and took its
    // Houdini leg with it. The backups say the SCRIPT did not finish tidying;
    // only the `.dth` says whether the EXPORT landed.
    const verdict = exportSetDeath(
      ['LaraCroft_G81_Thick.abc', 'LaraCroft_G81_Thick.dth', 'LaraCroft_G81_Thick.abc.dthprev'],
      'LaraCroft_G81_Thick.dth',
      607341,
    )
    expect(verdict.dead).toBe('')
    expect(verdict.warning).toContain('LaraCroft_G81_Thick.abc.dthprev')
  })

  it('judges a 0-byte manifest dead with the backups already purged', () => {
    expect(
      exportSetDeath(['LaraCroft_G81.abc', 'LaraCroft_G81.dth'], 'LaraCroft_G81.dth', 0).dead,
    ).toContain('0 bytes')
  })

  it('judges a missing manifest dead', () => {
    const verdict = exportSetDeath(['LaraCroft_G81.abc'], 'LaraCroft_G81.dth', null)
    expect(verdict.dead).toContain('never produced')
    expect(verdict.warning).toBe('')
  })

  it('calls a clean landed set landed, with nothing to report', () => {
    expect(
      exportSetDeath(
        ['LaraCroft_G81.abc', 'LaraCroft_G81.dth', 'LaraCroft_G81.fbx', 'LaraCroft_G81.log'],
        'LaraCroft_G81.dth',
        607436,
      ),
    ).toEqual({ dead: '', warning: '' })
  })

  it("scopes the backup check to THIS set's prefix — another character's leftovers prove nothing", () => {
    expect(
      exportSetDeath(['LaraCroft_G81.dth', 'OtherChar.dth.dthprev'], 'LaraCroft_G81.dth', 607436),
    ).toEqual({ dead: '', warning: '' })
  })

  it('matches case-insensitively — the folder listing spells names, not keys', () => {
    expect(
      exportSetDeath(['laracroft_g81.ABC.DTHPREV'], 'LaraCroft_G81.dth', 607436).warning,
    ).toContain('.DTHPREV')
  })

  it('skips the manifest checks for a hair-only run (undefined size)', () => {
    expect(exportSetDeath(['LaraCroft_G81_Hair_X_grooms.abc'], 'LaraCroft_G81.dth')).toEqual({
      dead: '',
      warning: '',
    })
    // …and a hair-only run never fails on backups either.
    const verdict = exportSetDeath(['LaraCroft_G81_Hair_X_grooms.abc.dthprev'], 'LaraCroft_G81.dth')
    expect(verdict.dead).toBe('')
    expect(verdict.warning).toContain('.dthprev')
  })
})

describe('houdiniRunLooksDead — the guard that decides the log is worth a read', () => {
  const res = (over: Record<string, unknown>) =>
    parseHoudiniResult(JSON.stringify({ state: 'running', total: 3, done: 1, ...over }))

  it('agrees with houdiniRunStateFrom on every combination', () => {
    // The point of exporting it: two copies of this rule would drift, and the
    // symptom — a dead run that never gets its reason — is silent. So the
    // predicate is checked against the state machine it guards, not on its own.
    const cases = [
      [null, true],
      [null, false],
      [res({}), true],
      [res({}), false],
      [res({ state: 'done', done: 3 }), true],
      [res({ state: 'done', done: 3 }), false],
    ] as const
    for (const [result, up] of cases) {
      expect(houdiniRunLooksDead(result, up)).toBe(houdiniRunStateFrom(result, up).state === 'dead')
    }
  })
})

describe('houdiniConsoleWorthReading — the api layer feeds the console to the right polls', () => {
  const res = (over: Record<string, unknown>) =>
    parseHoudiniResult(JSON.stringify({ state: 'running', total: 2, done: 1, ...over }))

  it('reads for a dead-looking run, never on the live 2.5s poll', () => {
    expect(houdiniConsoleWorthReading(null, false)).toBe(true)
    expect(houdiniConsoleWorthReading(res({}), false)).toBe(true)
    expect(houdiniConsoleWorthReading(res({}), true)).toBe(false)
    expect(houdiniConsoleWorthReading(null, true)).toBe(false)
  })

  it('reads for a finished run CLAIMING to be clean — the false-success shape', () => {
    // The backstop's whole channel: a backstop that is never fed its input is
    // no backstop, which is exactly how the first version of this fix shipped
    // — houdiniRunStateFrom knew what to look for, and the api layer's read
    // guard (dead runs only) never handed it the console.
    const clean = res({ state: 'done', done: 2, nodes: [{ node: '/obj/a', status: 'ok' }] })
    expect(houdiniConsoleWorthReading(clean, false)).toBe(true)
    expect(houdiniConsoleWorthReading(clean, true)).toBe(true)
  })

  it('skips the read when the run already reported a failure — it explains itself', () => {
    expect(
      houdiniConsoleWorthReading(
        res({ state: 'done', nodes: [{ node: '/obj/a', status: 'failed' }] }),
        true,
      ),
    ).toBe(false)
    expect(houdiniConsoleWorthReading(res({ state: 'failed', error: 'boom' }), true)).toBe(false)
  })
})

describe('houdiniRunFilesToClear — the handoff cleans up after itself', () => {
  const paths = { jobPath: 'X:/p/Kira/.dth_houdini_job.json', resultPath: 'X:/p/Kira/.dth_houdini_result.json' }

  it('clears nothing while the run is still going', () => {
    expect(houdiniRunFilesToClear({ state: 'starting', hasResult: false, ...paths })).toEqual([])
    expect(houdiniRunFilesToClear({ state: 'running', hasResult: true, ...paths })).toEqual([])
  })

  it('clears both files once the run has finished', () => {
    // The leftovers this fixes: neither file was ever deleted, so every
    // character that had run an export kept a job + result pair for good.
    expect(houdiniRunFilesToClear({ state: 'finished', hasResult: true, ...paths })).toEqual([
      paths.resultPath,
      paths.jobPath,
    ])
  })

  it('clears both when a started run died half-way', () => {
    expect(houdiniRunFilesToClear({ state: 'dead', hasResult: true, ...paths })).toEqual([
      paths.resultPath,
      paths.jobPath,
    ])
  })

  it('keeps the job of a run that never wrote a result', () => {
    // "dead" without a result can be a Houdini that just hasn't shown up in the
    // process list yet — deleting the job it is about to read would break it.
    // The next run overwrites it anyway, so leaving it costs nothing.
    expect(houdiniRunFilesToClear({ state: 'dead', hasResult: false, ...paths })).toEqual([])
  })
})

describe('the false success — a finished run whose console carries a traceback', () => {
  // The measured incident (2026-08-19). The `.hip` could not load its PoseAsset
  // CSV, so both DazToHue export nodes raised inside `do_export`; Houdini's
  // callback wrapper CAUGHT each one, printed it, and returned normally — so
  // 456.py saw a clean `pressButton()` and reported both nodes `ok`. The studio
  // toasted "2 exported in 17s" over an export that wrote nothing, and the 17s
  // (hython booting, loading, failing twice) was the only clue anything was
  // wrong. Verbatim tail of that run's console log.
  const CONSOLE = [
    'DTH Character Studio: loading D:/P/LaraCroft_G81/houdini/LaraCroft_G81_THICK.hiplc (headless)',
    'oplib:/Sop/DazToHuePoseAsset?Sop/DazToHuePoseAsset Warning(11): error binding handle sidefx_hud_button because it doesn\'t exist.',
    'Error running event handler:',
    'Traceback (most recent call last):',
    "FileNotFoundError: [Errno 2] No such file or directory: 'D:/P/.../LaraCroft_G81_Thick_pose_asset.csv'",
    'DTH Character Studio: 2 export node(s) match the selected scenes',
    'Error running callback:',
    "AttributeError: 'NoneType' object has no attribute 'attribValue'",
    'DTH Character Studio: /obj/DazToHue/DazToHueExport -> ok',
  ].join('\n')

  const finished = (statuses: Array<'ok' | 'skipped' | 'failed'>) =>
    parseHoudiniResult(
      JSON.stringify({
        state: 'done',
        nodes: statuses.map((status, i) => ({ node: `/obj/n${i}`, scene: `Scene${i}`, status })),
      }),
    )!

  it('names the swallowed error instead of letting an all-ok run read as clean', () => {
    const state = houdiniRunStateFrom(finished(['ok', 'ok']), false, CONSOLE)
    expect(state.state).toBe('finished')
    const problems = state.state === 'finished' ? state.problems : []
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('Houdini logged an error this run did not attribute to a node')
    expect(problems[0]).toContain('Error running event handler')
  })

  it('stays quiet when the console reads clean', () => {
    const clean = [
      'DTH Character Studio: 2 export node(s) match the selected scenes',
      'DTH Character Studio: /obj/DazToHue/DazToHueExport -> ok',
      'DTH Character Studio: batch finished - closing Houdini',
    ].join('\n')
    const state = houdiniRunStateFrom(finished(['ok', 'ok']), false, clean)
    expect(state.state === 'finished' ? state.problems : ['x']).toEqual([])
  })

  it('does not pile on when the run already reported a failure of its own', () => {
    // Past that point the run is explaining itself, and repeating the console
    // line would just say the same thing twice in the same toast.
    const state = houdiniRunStateFrom(finished(['ok', 'failed']), false, CONSOLE)
    expect(state.state === 'finished' ? state.problems : ['x']).toEqual([])
    // Same for a RUN-LEVEL failure (456.py's own crash writes state 'failed'):
    // the error field carries it, and the backstop would just echo the log
    // line that error came from.
    const crashed = parseHoudiniResult(
      JSON.stringify({ state: 'failed', error: 'Traceback (most recent call last)…', nodes: [] }),
    )!
    const failedState = houdiniRunStateFrom(crashed, false, CONSOLE)
    expect(failedState.state === 'finished' ? failedState.problems : ['x']).toEqual([])
  })

  it('a Houdini WARNING is not an error — the hud-button line must not trip it', () => {
    // That line is in every single run of this project. Treating it as failure
    // would make the warning permanent and therefore invisible.
    expect(
      houdiniConsoleFailure(
        'oplib:/Sop/X Warning(11): error binding handle sidefx_hud_button because it does not exist.',
      ),
    ).toBe('')
  })

  it("a failed NODE's cause becomes the run's error when the top level has none", () => {
    // 456.py marks a swallowed blow-up on the NODE ("the HDA raised behind
    // Houdini's callback wrapper: ..."), and a 'done' result has no top-level
    // error — without this fallback the toast said "1 failed" and the result
    // file holding the cause was deleted with the run.
    const state = houdiniRunStateFrom(
      parseHoudiniResult(
        JSON.stringify({
          state: 'done',
          nodes: [
            { node: '/obj/a', status: 'ok' },
            {
              node: '/obj/b',
              status: 'failed',
              error: "the HDA raised behind Houdini's callback wrapper: AttributeError: ...",
            },
          ],
        }),
      ),
      false,
    )
    expect(state.state === 'finished' ? state.error : '').toContain('callback wrapper')
    // A top-level error still wins — it describes the RUN, not one node.
    const topLevel = houdiniRunStateFrom(
      parseHoudiniResult(
        JSON.stringify({
          state: 'done',
          error: 'the whole run said so',
          nodes: [{ node: '/obj/b', status: 'failed', error: 'node-level' }],
        }),
      ),
      false,
    )
    expect(topLevel.state === 'finished' ? topLevel.error : '').toBe('the whole run said so')
  })

  it('caps a long line so the toast stays readable', () => {
    const long = `Error running callback: ${'x'.repeat(400)}`
    const found = houdiniConsoleFailure(long)
    expect(found.length).toBe(160)
    expect(found.endsWith('\u2026')).toBe(true)
  })
})
