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
    const missing = prefill.missing.includes(CSV_PARM)
    const fillable = prefill.fillable.includes(CSV_PARM)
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

/** What the scan reports about a project's stored file references. */
export interface ScannedRefs {
  collapsible: number
  foreign: number
  broken: ReadonlyArray<string>
  /** Pre-v63 `$HIP/../…` paths — they RESOLVE, but leave the houdini folder,
   *  so the repath re-anchors them on `$JOB`. Counted separately by the scan
   *  (`_project_ref_info` puts a path in one bucket or the other), and folded
   *  back into the plan's `collapsible` because the run treats them the same. */
  hipRelative: ReadonlyArray<string>
  /** Paths under a FOREIGN library root whose library-relative tail exists
   *  under `$DAZ3D_LIB` — unique paths, not per-parm counts, so the number
   *  reads "N files", the same unit `missingTextures` uses. The run rewrites
   *  them (`_lib_rehome`); a path here is fixable, not `foreign`. */
  rehomable: ReadonlyArray<string>
}

/** A project as the General tab sees it. */
export interface ScannedProject {
  hipPath: string
  ok: boolean
  job: string
  refs: ScannedRefs
}

/**
 * What a repath would do across the selected projects, and whether it may run.
 *
 * **Gated on `$JOB` being correct**, and that is not a formality: a path is
 * collapsed against whatever `$JOB` the scene currently carries, so repathing a
 * project whose `$JOB` is still the pre-v0.64 `houdini/houdini-project` would
 * store every export path relative to the wrong folder. Measured on a real
 * project: with the stale `$JOB` the scan reports 0 collapsible references and
 * 2 foreign ones; after the `$JOB` repair the same file reports 2 collapsible
 * and 0 foreign. Same file, opposite answer — so the order is load-bearing, and
 * the row says so rather than letting the user find out.
 *
 * The Python refuses a mismatch too; this is what stops the user reaching it.
 *
 * **Everything the run can fix must be counted here**, because this is also the
 * gate: the button is disabled on an empty `targets`. Two separate bugs came
 * from counting less than the run does — a `$HIP/../` project (flagged by the
 * card, nothing else to do) and a project whose export root MOVED (every import
 * broken, nothing absolute left) both reported "nothing to do" while their own
 * badges told the user to press the button.
 */
export function planRepath(
  projects: ReadonlyArray<ScannedProject>,
  charFolder: string,
): {
  /** Projects a run would be sent — readable, `$JOB` correct, something to do. */
  targets: Array<string>
  /** References the run will rewrite so they sit under a root: the absolute ones
   *  it can collapse PLUS the pre-v63 `$HIP/../…` it re-anchors on `$JOB`. One
   *  number because `op_repath` does one thing to both and reports them as one
   *  `collapsed` count — and because leaving the second out is what made the
   *  button refuse the very projects the card's `hip-relative` badge sends here. */
  collapsible: number
  broken: number
  /** Unique files under a foreign library root the run will repoint at
   *  `$DAZ3D_LIB`. Its own number, not folded into `collapsible`: the dialog
   *  must say which rewrites change WHICH file the scene reads. */
  rehomable: number
  foreign: number
  /** Projects held back because their `$JOB` still differs. */
  blockedByJob: Array<string>
  reason: string
} {
  const readable = projects.filter((project) => project.ok)
  const blockedByJob = readable
    .filter((project) => project.job.trim() !== '' && !sameFolder(project.job, charFolder))
    .map((project) => project.hipPath)
  const eligible = readable.filter(
    (project) => project.job.trim() !== '' && sameFolder(project.job, charFolder),
  )
  // Four kinds of work, and ALL FOUR have to be here: a project can need only
  // the `$HIP/../…` re-anchor (its paths resolve and none is absolute), one
  // whose export folder moved has nothing else either — every import broke, and
  // `refs.broken` is the only trace of it — and one whose LIBRARY moved has
  // only `rehomable` paths. Miss one and the button greys out while the card's
  // own badge tells the user to press it.
  const work = (refs: ScannedRefs) =>
    refs.collapsible + refs.hipRelative.length + refs.broken.length + refs.rehomable.length
  const targets = eligible.filter((project) => work(project.refs) > 0).map((project) => project.hipPath)
  const sum = (pick: (refs: ScannedRefs) => number) =>
    eligible.reduce((total, project) => total + pick(project.refs), 0)

  return {
    targets,
    collapsible: sum((refs) => refs.collapsible + refs.hipRelative.length),
    broken: sum((refs) => refs.broken.length),
    rehomable: sum((refs) => refs.rehomable.length),
    foreign: sum((refs) => refs.foreign),
    blockedByJob,
    reason:
      blockedByJob.length > 0
        ? 'Repair the project settings first — until then these paths would be stored relative to the old project folder.'
        : targets.length === 0
          ? 'Every reference is already relative, and nothing is broken.'
          : '',
  }
}

/**
 * The projects a repair would actually write — those whose `$JOB`, FPS,
 * playbar range or Dicktator node values differ.
 *
 * A project the scan could not read, or that reported no `$JOB`/no FPS/no
 * readable range at all, is never queued for THAT value: it is UNKNOWN, not
 * wrong, and writing one would be a guess over something nobody managed to
 * look at. The three are judged independently, so a project with a correct
 * `$JOB` and a 24 fps timeline is still queued — one run opens the file once
 * and fixes whichever is actually off (`op_defaults` compares each before it
 * writes).
 */
export function projectsNeedingRepair(
  projects: ReadonlyArray<{
    hipPath: string
    ok: boolean
    job: string
    fps?: number
    timeline?: ScannedTimeline
    dicktator?: ReadonlyArray<DicktatorChange>
  }>,
  charFolder: string,
): Array<string> {
  return projects
    .filter((p) => {
      if (!p.ok) return false
      const staleJob = p.job.trim() !== '' && !sameFolder(p.job, charFolder)
      const staleFps = p.fps !== undefined && p.fps > 0 && !sameFps(p.fps)
      const staleRange = timelineRangeDiffers(p.timeline)
      return staleJob || staleFps || staleRange || (p.dicktator ?? []).length > 0
    })
    .map((project) => project.hipPath)
}
