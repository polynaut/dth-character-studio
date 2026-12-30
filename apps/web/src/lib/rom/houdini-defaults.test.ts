import { describe, expect, it } from 'vitest'

import {
  defaultsRowsFor,
  sameFolder,
} from './houdini-defaults.ts'

/**
 * The `$JOB` values are REAL, read out of the two projects with hython:
 *
 *   PlaygroundAssets_Ita.hiplc  $JOB = …/characters/Ita/houdini/houdini-project
 *   KiraDefault_G9_GP.hiplc     $JOB = …/characters/kira/houdini/KiraDefault_G9_GP
 *
 * Ita is the case #701 exists for — a project created before v0.64, still
 * carrying the folder that sits BELOW the exports and so can never collapse a
 * picked export path.
 */

const ITA = 'D:/Perforce/playground__assets/characters/Ita'
const ITA_STALE_JOB = `${ITA}/houdini/houdini-project`

describe('sameFolder', () => {
  it('ignores separator style and case — these are Windows paths', () => {
    expect(sameFolder('D:\\chars\\Ita', 'D:/chars/ita')).toBe(true)
  })

  it('ignores one trailing separator', () => {
    expect(sameFolder('D:/chars/Ita/', 'D:/chars/Ita')).toBe(true)
  })

  it('does not call two different folders the same', () => {
    expect(sameFolder(ITA_STALE_JOB, ITA)).toBe(false)
    // A prefix is not a match — the stale value is literally under the right one.
    expect(sameFolder(`${ITA}/houdini`, ITA)).toBe(false)
  })

  it('treats an unreadable value as no match rather than a match', () => {
    // Both empty would compare equal by string, and would then render as
    // "matches" for a project nothing could be read from.
    expect(sameFolder('', '')).toBe(false)
    expect(sameFolder('', ITA)).toBe(false)
  })
})

describe('defaultsRowsFor', () => {
  it('flags the pre-v0.64 $JOB', () => {
    const [job] = defaultsRowsFor({ job: ITA_STALE_JOB }, ITA)

    expect(job?.matches).toBe(false)
    expect(job?.current).toBe(ITA_STALE_JOB)
    expect(job?.expected).toBe(ITA)
    expect(job?.actionable).toBe(true)
  })

  it('reports a repaired project as matching', () => {
    const [job] = defaultsRowsFor({ job: ITA }, ITA)
    expect(job?.matches).toBe(true)
    expect(job?.status).toBe('matches')
  })

  it('calls an unreadable value unknown, not different', () => {
    // "differs" invites a repair; nobody managed to read this one, so the
    // honest state is its own.
    const [job] = defaultsRowsFor({ job: '' }, ITA)
    expect(job?.status).toBe('unknown')
    expect(job?.matches).toBe(false)
  })

  it('reports $JOB and nothing else', () => {
    // $HIP was a second row until v0.68. It is derived from where the `.hip`
    // sits, so it could never differ from itself and could never be actioned —
    // a check that cannot fail beside an action that cannot run.
    const rows = defaultsRowsFor({ job: ITA }, ITA)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.key).toBe('job')
  })
})

// The timeline row. DazToHue's import node sets the FPS when it LOADS the files
// (mrpdean), so this is about the projects where that has not happened: one the
// studio generated headlessly, and one built by hand before any import.
describe('defaultsRowsFor — the timeline row', () => {
  const rowFor = (fps: number | undefined) =>
    defaultsRowsFor({ job: ITA, fps }, ITA).find((row) => row.key === 'fps')

  it('is absent when the scan has no FPS at all', () => {
    // An older stored scan predates the field entirely — it must not produce a
    // verdict about something nobody read.
    expect(rowFor(undefined)).toBeUndefined()
  })

  it('flags Houdini’s own 24 as differing, and is actionable', () => {
    const row = rowFor(24)
    expect(row?.status).toBe('differs')
    expect(row?.current).toBe('24')
    expect(row?.expected).toBe('30')
    expect(row?.actionable).toBe(true)
  })

  it('reports 30 as matching', () => {
    expect(rowFor(30)?.status).toBe('matches')
    expect(rowFor(30)?.matches).toBe(true)
  })

  it('calls a 0 unknown, not different', () => {
    // 0 is what a project that would not open reports. "differs" invites a
    // repair over a value nobody managed to read.
    expect(rowFor(0)?.status).toBe('unknown')
    expect(rowFor(0)?.verdict).toBe('could not be read')
    expect(rowFor(0)?.current).toBe('')
  })

  it('keeps a real broadcast rate legible rather than rounding it away', () => {
    expect(rowFor(29.97)?.status).toBe('differs')
    expect(rowFor(29.97)?.current).toBe('29.97')
  })
})

describe('defaultsRowsFor — the range row', () => {
  const rowFor = (timeline: Parameters<typeof defaultsRowsFor>[0]['timeline']) =>
    defaultsRowsFor({ job: ITA, timeline }, ITA).find((row) => row.key === 'range')

  it('is absent when the scan has no timeline field at all', () => {
    // An older stored scan predates the field entirely — same rule as the FPS.
    expect(rowFor(undefined)).toBeUndefined()
  })

  it("flags a playbar still on Houdini's default over a longer Alembic, and is actionable", () => {
    const row = rowFor({ start: 1, end: 240, known: true, abcStart: 0, abcEnd: 981, abcKnown: true })
    expect(row?.status).toBe('differs')
    expect(row?.current).toBe('1 – 240')
    expect(row?.expected).toContain('0 – 981')
    expect(row?.actionable).toBe(true)
  })

  it('reports a matching range as matching, float noise included', () => {
    const row = rowFor({
      start: 0,
      end: 981.0000001,
      known: true,
      abcStart: 0,
      abcEnd: 981,
      abcKnown: true,
    })
    expect(row?.status).toBe('matches')
    expect(row?.matches).toBe(true)
  })

  it('calls a missing Alembic unknown — and NOT actionable, with the reason', () => {
    // A project generated before its Daz export has no file to read the range
    // off; there is nothing to write, and the row says what to do instead.
    const row = rowFor({ start: 1, end: 240, known: true, abcStart: 0, abcEnd: 0, abcKnown: false })
    expect(row?.status).toBe('unknown')
    expect(row?.verdict).toBe('no Alembic to read it from yet')
    expect(row?.actionable).toBe(false)
    expect(row?.reason).toContain('Daz export')
  })

  it('calls an unreadable playbar unknown, not different', () => {
    const row = rowFor({ start: 0, end: 0, known: false, abcStart: 0, abcEnd: 981, abcKnown: true })
    expect(row?.status).toBe('unknown')
    expect(row?.verdict).toBe('could not be read')
    expect(row?.current).toBe('')
  })
})

// The PoseAsset CSV-path row. It exists because "not filled in" and "your
// DazToHue hasn't got that parameter" are different answers, and only the first
// one is something the user can act on.
describe('defaultsRowsFor — the CSV path row', () => {
  const CHAR = 'D:/proj/Kira'
  const scanned = (fillable: Array<string>, missing: Array<string>) => ({
    job: CHAR,
    prefill: { fillable, missing },
  })

  it('is absent when the scan says nothing about prefill at all', () => {
    // An older scan shape (or a project that failed to open) must not invent a
    // verdict about a parameter nobody looked at.
    expect(defaultsRowsFor({ job: CHAR }, CHAR).map((r) => r.key)).toEqual(['job'])
  })

  it('reports a blank parm as actionable — Fill network writes it', () => {
    const row = defaultsRowsFor(scanned(['pose_asset_csv_file_path'], []), CHAR)[1]
    expect(row.key).toBe('csv')
    expect(row.status).toBe('differs')
    expect(row.verdict).toBe('not filled in')
    expect(row.actionable).toBe(true)
  })

  it('reports a DazToHue without the parm as NOT actionable, and says why', () => {
    const row = defaultsRowsFor(scanned([], ['pose_asset_csv_file_path']), CHAR)[1]
    expect(row.status).toBe('unknown')
    expect(row.verdict).toBe('your DazToHue has no such parameter')
    expect(row.actionable).toBe(false)
    expect(row.reason).toMatch(/Update DazToHue/)
  })

  it('recognises the parm in the label a real scan reports', () => {
    const label = '/obj/DazToHue/DazToHuePoseAsset pose_asset_csv_file_path'
    expect(defaultsRowsFor(scanned([label], []), CHAR)[1].status).toBe('differs')
    expect(defaultsRowsFor(scanned([], [label]), CHAR)[1].status).toBe('unknown')
  })

  it('reports a filled parm as matching', () => {
    const row = defaultsRowsFor(scanned([], []), CHAR)[1]
    expect(row.status).toBe('matches')
    expect(row.matches).toBe(true)
    expect(row.actionable).toBe(false)
  })
})

describe('the Dicktator node values', () => {
  const CHAR = 'D:/proj/Matt'
  const dicktator = ['', '1'].flatMap((n) => [
    {
      label: `/obj/DazToHue/DazToHuePoseAsset${n} pose_asset_gen_calculate_from`,
      from: 'Rest Pose',
      to: 'Animation Frame',
    },
    {
      label: `/obj/DazToHue/DazToHueExport${n} export_gen_pose_asset_animation`,
      from: 'off',
      to: 'on',
    },
  ])

  it('show as one row, each value once, and only when something differs', () => {
    const row = defaultsRowsFor({ job: CHAR, dicktator }, CHAR)[1]
    expect(row.key).toBe('dicktator')
    expect(row.current).toBe('GEN Calculate From: Rest Pose, Export GEN Pose Asset Animation: off')
    expect(row.expected).toBe(
      'GEN Calculate From: Animation Frame, Export GEN Pose Asset Animation: on',
    )
    expect(defaultsRowsFor({ job: CHAR, dicktator: [] }, CHAR)).toHaveLength(1)
  })
})
