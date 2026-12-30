/**
 * The per-project Houdini settings the studio knows the right value for.
 *
 * `$JOB` is scene state — `hou.putenv('JOB', …)` saved with the `.hip` — so a
 * project keeps whatever it was created with, forever. That is the whole reason
 * this exists: v0.64 bakes `$JOB` to the CHARACTER folder for newly generated
 * projects, but every project that already exists still carries
 * `<char>/houdini/houdini-project`.
 *
 * Why it matters (measured with `hou.text.collapseCommonVars`, the call
 * Houdini's own file picker uses to turn a chosen path back into a variable):
 *
 * | `$JOB` | a picked export collapses to |
 * | --- | --- |
 * | `<char>/houdini/houdini-project` | an ABSOLUTE path |
 * | `<char>` (the character folder) | `$JOB/houdini/daz-export/…` |
 *
 * A path above `$HIP` collapses only when it sits under `$JOB`, and the old
 * value sits BELOW the exports, so it could never help. `$HIP` still wins for
 * paths inside the houdini folder, so repointing `$JOB` disturbs nothing.
 *
 * The scene's **FPS** is the second value of this kind, and it is scene state in
 * exactly the same way. `$HIP` is not: it is derived from the scene's own
 * location and was never actionable, so reporting it was noise (dropped in
 * v0.68).
 *
 * The rows are computed here rather than in the panel so the decision is
 * testable, and so the "does this project differ?" comparison is the same one
 * `op_defaults` (`houdini-runtime/material_utils.py`) makes before it writes.
 */

/**
 * The timeline the DazToHue pipeline runs at.
 *
 * A ROM is one pose per FRAME, and the Daz side emits its keys in SECONDS —
 * `apps/desktop/src/poses.rs` turns a `.duf`'s key times back into frames with
 * the same 30, and the PoseAsset CSV names frame numbers. So a Houdini scene on
 * Houdini's own default (24) lands every imported ROM frame somewhere between
 * two of its own, and the CSV's frame numbers stop naming the poses they were
 * generated for.
 *
 * DazToHue itself sets this: per mrpdean, *"the DTH import node sets the FPS for
 * you when you load the files"*. That is the load-bearing detail for the studio —
 * it means the value is only ever wrong where that trigger has not run, which is
 * precisely a project the studio generated HEADLESSLY (hython builds the network
 * and sets the parms directly; nothing loads a file), and a project the user
 * built before importing anything. Both are covered here: generation sets it
 * (`create_houdini_project`), the scan reads it back, and this checks it.
 */
export const DTH_FPS = 30

/** Whether a scanned FPS is the pipeline's. Tolerant because Houdini's FPS is a
 *  float (23.976, 29.97 are real values) and an exact `===` on a value that made
 *  the JSON round trip is the wrong kind of strict. */
export function sameFps(value: number, expected: number = DTH_FPS): boolean {
  return Number.isFinite(value) && Math.abs(value - expected) < 0.001
}

/** How a scanned FPS reads on screen — `30` rather than `30.0`, but `29.97`
 *  intact. */
export function formatFps(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : ''
}

/** Both sides of the playbar-range check, as the scan reports them
 *  (`timelineInfoSchema`). Each side carries its own `known` flag; unknown is
 *  never treated as "differs". */
export interface ScannedTimeline {
  /** The playbar range the scene carries. */
  start: number
  end: number
  known: boolean
  /** What the Import network's Alembic file says the range should be. */
  abcStart: number
  abcEnd: number
  abcKnown: boolean
}

/** Whether two frame numbers are the same — the exact complement of
 *  `FRAME_EPSILON` in material_utils.py, same contract as `sameFps`: the
 *  studio decides what to queue, the Python decides whether to write, and the
 *  two must agree or the drawer offers a repair that reports "already
 *  correct". */
export function sameFrame(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.001
}

/** How a frame number reads on screen — `981` rather than `981.0` (Houdini
 *  reports the playbar as floats). */
export function formatFrame(value: number): string {
  return formatFps(value)
}

/** Whether a scanned playbar range DIFFERS from what the project's own Alembic
 *  file says it should be. False whenever either side is unknown — a project
 *  generated before its Daz export has no file to read, and that is not a
 *  fault of the scene's range. ONE computation shared by the badge
 *  (`validateHoudiniProject`), the Defaults rows and the repair queue, so the
 *  three can never disagree about the same scan. */
export function timelineRangeDiffers(timeline: ScannedTimeline | undefined): boolean {
  if (!timeline || !timeline.known || !timeline.abcKnown) return false
  return !sameFrame(timeline.start, timeline.abcStart) || !sameFrame(timeline.end, timeline.abcEnd)
}

/** A playbar range on screen: `1 – 981`. */
export function formatFrameRange(start: number, end: number): string {
  return `${formatFrame(start)} – ${formatFrame(end)}`
}

/** One node value the scan found on a Dicktator network, and what it should be. */
export interface DicktatorChange {
  /** `<node path> <parm name>`. */
  label: string
  from: string
  to: string
}

/** The parameters' names as Houdini shows them. */
const DICKTATOR_PARMS: Record<string, string> = {
  pose_asset_gen_global_prefix: 'GEN Morph Prefix',
  pose_asset_gen_calculate_from: 'GEN Calculate From',
  export_gen_pose_asset_animation: 'Export GEN Pose Asset Animation',
}

/** The Dicktator values on screen: `GEN Calculate From: Rest Pose`, each once —
 *  a project with several networks usually needs the same on all of them. */
export function formatDicktator(
  changes: ReadonlyArray<DicktatorChange>,
  side: 'from' | 'to',
): string {
  const lines = changes.map((change) => {
    const parm = change.label.split(' ').pop() ?? ''
    return `${DICKTATOR_PARMS[parm] ?? parm}: ${change[side]}`
  })
  return [...new Set(lines)].join(', ')
}

/** A per-project setting the studio can check, and sometimes repair. */
export interface DefaultsRow {
  key: 'job' | 'fps' | 'range' | 'dicktator' | 'csv'
  label: string
  /** What the scene carries today ('' when the scan could not read it). */
  current: string
  /** What the studio expects. */
  expected: string
  /**
   * `unknown` is NOT `differs`. An unreadable value is a scan problem, and
   * offering to "repair" it would be writing a guess over something nobody
   * looked at — so the row says so and the action skips it.
   */
  status: 'matches' | 'differs' | 'unknown'
  /** What the status reads as on screen. Spelled per row because "unknown"
   *  means different things: nobody could READ the $JOB, versus a DazToHue
   *  release that simply has no such parameter. */
  verdict: string
  matches: boolean
  /** Whether the studio can write this. */
  actionable: boolean
  /** Why this row cannot be actioned, for the disabled state. */
  reason: string
}

/** Windows path compare: separators and case are not differences. */
export function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) =>
    p
      .trim()
      .replace(/\\/g, '/')
      // Not /\/+$/ — that shape is a polynomial-ReDoS CodeQL alert. Trim one
      // separator at a time instead (see lib/path-trim.ts for the same rule).
      .replace(/[^/]\/$/, (m) => m[0] ?? '')
      .toLowerCase()
  const left = norm(a)
  const right = norm(b)
  return left !== '' && left === right
}

/**
 * The Defaults rows for one scanned project.
 *
 * `charFolder` is the character's own folder — the value v0.64 bakes and the
 * one a repair writes.
 *
 * `$HIP` used to be reported here beside `$JOB`. It was dropped in v0.68: it is
 * DERIVED from where the `.hip` sits and can never be anything else, so the row
 * could only ever restate the scene's own location — a check that cannot fail,
 * next to an action that could never run.
 */
export function defaultsRowsFor(
  scanned: {
    job: string
    /** The scene's FPS. `0` = the scan has no value (an older stored scan, or a
     *  project it could not open) and the row reads `unknown` — never
     *  `differs`, which would offer to write over something nobody read. */
    fps?: number
    /** The playbar range beside what the Alembic says — absent on a scan
     *  stored before the field existed, which reads `unknown`, never
     *  `differs`. */
    timeline?: ScannedTimeline
    /** Dicktator node values that still differ. Empty or absent = no row. */
    dicktator?: ReadonlyArray<DicktatorChange>
    prefill?: { fillable: ReadonlyArray<string>; missing: ReadonlyArray<string> }
  },
  charFolder: string,
): Array<DefaultsRow> {
  const matches = sameFolder(scanned.job, charFolder)
  const jobStatus = scanned.job.trim() === '' ? 'unknown' : matches ? 'matches' : 'differs'
  const rows: Array<DefaultsRow> = [
    {
      key: 'job',
      label: 'Project folder ($JOB)',
      current: scanned.job,
      expected: charFolder,
      status: jobStatus,
      verdict: jobStatus === 'unknown' ? 'could not be read' : jobStatus,
      matches,
      actionable: true,
      reason: '',
    },
  ]
  // The timeline. A scan that has no number for it (0) says so rather than
  // guessing — the same rule as an unreadable `$JOB`.
  const fps = scanned.fps
  if (fps !== undefined) {
    const fpsKnown = Number.isFinite(fps) && fps > 0
    const fpsMatches = sameFps(fps)
    const fpsStatus = !fpsKnown ? 'unknown' : fpsMatches ? 'matches' : 'differs'
    rows.push({
      key: 'fps',
      label: 'Timeline (FPS)',
      current: fpsKnown ? formatFps(fps) : '',
      expected: formatFps(DTH_FPS),
      status: fpsStatus,
      verdict: fpsStatus === 'unknown' ? 'could not be read' : fpsStatus,
      matches: fpsMatches,
      // Repaired by the same run as `$JOB` — one file open, one backup.
      actionable: true,
      reason: '',
    })
  }
  // The playbar range — the third scene-state value of the family, and the one
  // whose right answer the studio does NOT know itself: it is whatever the
  // project's own Alembic file says (the Import node's routine, per mrpdean).
  // Reported only once the scan carries the field at all; "the Alembic could
  // not be read" is its own kind of unknown, spelled per row like the others.
  const timeline = scanned.timeline
  if (timeline) {
    const differs = timelineRangeDiffers(timeline)
    const rangeStatus = !timeline.known || !timeline.abcKnown ? 'unknown' : differs ? 'differs' : 'matches'
    rows.push({
      key: 'range',
      label: 'Timeline range (frames)',
      current: timeline.known ? formatFrameRange(timeline.start, timeline.end) : '',
      expected: timeline.abcKnown
        ? `${formatFrameRange(timeline.abcStart, timeline.abcEnd)} (the Alembic’s own range)`
        : 'the Alembic’s own range',
      status: rangeStatus,
      verdict: !timeline.known
        ? 'could not be read'
        : !timeline.abcKnown
          ? 'no Alembic to read it from yet'
          : differs
            ? 'differs'
            : 'matches',
      matches: rangeStatus === 'matches',
      // Repaired by the same run as `$JOB` and the FPS — one file open, one
      // backup — but only when an Alembic answered; without one there is
      // nothing to write.
      actionable: timeline.abcKnown,
      reason: timeline.abcKnown
        ? ''
        : 'Run the Daz export first — the range is read off the exported Alembic file.',
    })
  }
  // Only when something differs: most projects have no Dicktator network, and a
  // scan cannot tell "all set" from "none here".
  const dicktator = scanned.dicktator ?? []
  if (dicktator.length > 0) {
    rows.push({
      key: 'dicktator',
      label: 'Dicktator 9 settings',
      current: formatDicktator(dicktator, 'from'),
      expected: formatDicktator(dicktator, 'to'),
      status: 'differs',
      verdict: 'differs',
      matches: false,
      actionable: true,
      reason: '',
    })
  }
  // The PoseAsset CSV path — reported only once the scan has an opinion about
  // it. Three states, and the middle one is why this row exists at all: the
  // parameter arrived in a later DazToHue, so "not filled in" and "your version
  // hasn't got it" are different answers and only one of them is actionable.
  const prefill = scanned.prefill
  if (prefill) {
    const fillable = prefill.fillable.some(isCsvParm)
    const missing = !fillable && prefill.missing.some(isCsvParm)
    rows.push({
      key: 'csv',
      label: 'PoseAsset CSV path',
      current: missing ? '' : fillable ? '(not set)' : '(set)',
      expected: 'the character’s generated CSV',
      status: missing ? 'unknown' : fillable ? 'differs' : 'matches',
      verdict: missing
        ? 'your DazToHue has no such parameter'
        : fillable
          ? 'not filled in'
          : 'filled in',
      matches: !missing && !fillable,
      // Fill network writes it — but only when the parm is actually there.
      actionable: fillable,
      reason: missing
        ? 'Update DazToHue to the release with the CSV-path-driven PoseAsset node.'
        : '',
    })
  }
  return rows
}

/** The DazToHue PoseAsset node's CSV-path parameter (absent before the
 *  CSV-path-driven release — `PREFILL_PARMS` in material_utils.py). */
export const CSV_PARM = 'pose_asset_csv_file_path'

/** The parm name of a prefill label. The scan reports `<node path> <parm>`
 *  (`_prefill_scan` in material_utils.py). */
export function prefillParm(label: string): string {
  return label.split(' ').pop() ?? label
}

export function isCsvParm(label: string): boolean {
  return prefillParm(label) === CSV_PARM
}
