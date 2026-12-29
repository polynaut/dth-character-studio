/**
 * Starting a DTH Export run — the decision the export panel's Start button
 * makes, in one place so a run started without the panel (an MCP tool) goes
 * through the same re-probes and refusals.
 *
 * Two halves: {@link launchExportRun} takes a finished selection and starts
 * the right leg (it is the panel's old `onExport`, minus the React state), and
 * {@link planExportRun} builds a selection from a request that names only what
 * it cares about, filling the rest in by the panel's own defaults.
 */
import { sceneHairExportEnabled } from '@dth/rom'

import {
  executeCharacterJobs,
  fetchCachedHoudiniScans,
  fetchExecuteScenes,
  fetchSceneDthPaths,
  fetchUnrealSendPlan,
  fileExists,
  generateCharacterFiles,
  verifyDazExportsLanded,
} from '#/lib/rom/api.ts'
import {
  hipsForSelectedScenes,
  normalizeSceneKey,
  preCheckedScenes,
  scenesMissingExport,
  scenesMissingRomAnimation,
} from '#/lib/rom/execute-jobs.ts'

import type { Character } from '@dth/rom'
import type { ExecuteSceneStatus } from '#/lib/rom/api.ts'
import type { HoudiniRunMode, RunChoice } from '#/lib/rom/execute-jobs.ts'
import type { ExportRunController } from './controller.ts'

/** What a run is asked to do — every list in run order. */
export interface ExportRunSelection {
  mode: RunChoice
  scenes: Array<string>
  houdiniProjects: Array<string>
  houdiniMode: HoudiniRunMode
  /** The Unreal projects the run finishes into ([] = no send). */
  unrealProjects: Array<string>
  /** The export sets to hand over; [] = every set in the export folder. */
  unrealSets: Array<string>
  /** Which of those sets each project already holds — undefined when nobody
   *  looked (the run's rows then say a plain "Import"). */
  unrealLocated: Record<string, Record<string, string>> | undefined
}

export type ExportRunLaunch =
  | {
      outcome: 'started'
      /** Which leg the run begins with. */
      leg: 'daz'
      scenes: number
      dazWasRunning: boolean
    }
  | { outcome: 'started'; leg: 'houdini' | 'unreal' }
  | {
      outcome: 'refused'
      message: string
      description?: string
      /** The scene status the refusal was judged on — fresher than the
       *  caller's, which is exactly why it refused. */
      fresh?: Array<ExecuteSceneStatus>
    }

const stemOf = (path: string): string =>
  (path.split(/[\\/]/).pop() ?? path).replace(/\.[^./\\]+$/, '')

/** Modes that stop after Daz and write nothing Houdini or Unreal could take. */
export const isDazOnlyMode = (mode: RunChoice): boolean =>
  mode === 'rom-only' || mode === 'hair-only'

/**
 * The whole run is the Unreal send — nothing runs in Daz or Houdini: "Skip
 * Houdini" with either "Skip Daz" or no scene picked. Never under a Daz-only
 * mode, which can send nothing.
 */
export function isUnrealOnlyRun(selection: {
  mode: RunChoice
  houdiniMode: HoudiniRunMode
  scenes: ReadonlyArray<string>
}): boolean {
  return (
    selection.houdiniMode === 'skip' &&
    !isDazOnlyMode(selection.mode) &&
    (selection.mode === 'houdini-only' || selection.scenes.length === 0)
  )
}

/**
 * Start the run the selection describes, on this character's controller.
 *
 * Refusals come back as values (the panel lands them in its own state);
 * anything the handoff itself throws — no Daz library, a missing script,
 * several Daz Studios open (`MultipleDazInstancesError`) — is thrown on.
 */
export async function launchExportRun(
  run: ExportRunController,
  selection: ExportRunSelection,
): Promise<ExportRunLaunch> {
  const { projectId, characterId: id } = run
  const { mode, houdiniMode, scenes, houdiniProjects, unrealProjects, unrealSets } = selection
  const located = selection.unrealLocated
  const checked = new Set(scenes)
  // Nothing to run in Daz OR Houdini: this IS the "just re-import in Unreal"
  // case, and it is one file write away.
  if (isUnrealOnlyRun(selection)) {
    run.beginUnrealOnly(unrealProjects, unrealSets, located)
    return { outcome: 'started', leg: 'unreal' }
  }
  // Skip Daz: the Houdini selection IS the run — the same machinery the
  // after-batch continuation drives, minus the batch.
  if (mode === 'houdini-only') {
    // Belt and braces, the export-only re-probe's sibling: a caller's scene
    // status is a snapshot, and an export folder can be cleared while it sits
    // open — a vanished `.dth` must land back with the caller, not in a
    // Houdini session with nothing to import.
    if (houdiniMode === 'export-selected') {
      const fresh = await fetchExecuteScenes({ data: { projectId, id } })
      const missing = scenesMissingExport('houdini-only', fresh, checked)
      if (missing.length > 0) {
        const names = missing.map((s) => stemOf(s.scenePath))
        return {
          outcome: 'refused',
          fresh,
          message: `No Daz export on disk for ${names.join(', ')} — run ROM + Export first, or unselect ${missing.length === 1 ? 'it' : 'them'}.`,
        }
      }
      // PRESENT is not LANDED. `exportExists` above is `mtime > 0` — which a
      // 0-byte `.dth` has too, and that is exactly what a Daz export the script
      // engine killed mid-Alembic leaves behind (see `verifyDazExportsLanded`).
      // "Skip Daz — use last exports" is the one mode whose entire input is
      // what happens to be on disk, so it is the one that most needs the same
      // verdict the after-batch continuation gets: without it the corpse a
      // crashed export left days ago cooks into a green Houdini checkmark,
      // which is the cascade this guard exists to stop, reached from the other
      // end.
      const dead = (
        await verifyDazExportsLanded({
          data: { projectId, id, scenes, requireDth: true },
        }).catch(() => [])
      ).filter((set) => set.reason)
      if (dead.length > 0) {
        return {
          outcome: 'refused',
          message: `The Daz export on disk did not land for ${dead.map((set) => set.label).join(', ')} — export ${dead.length === 1 ? 'that scene' : 'those scenes'} again before running Houdini over it.`,
          description: dead.map((set) => `${set.label}: ${set.reason}`).join('\n'),
        }
      }
    }
    run.beginHoudiniQueue(houdiniProjects, scenes, unrealProjects, unrealSets, located)
    return { outcome: 'started', leg: 'houdini' }
  }
  // Belt and braces for "Export only": a ROM animation deleted since the
  // caller looked (in Daz, by hand) would ride the stale go-ahead into the
  // handoff. Re-probe at the decision point; a refusal carries the fresh
  // status back instead of a failure after the fact.
  if (mode === 'export-only') {
    const fresh = await fetchExecuteScenes({ data: { projectId, id } })
    const missing = scenesMissingRomAnimation('export-only', fresh, checked)
    if (missing.length > 0) {
      const names = missing.map((s) => stemOf(s.scenePath))
      return {
        outcome: 'refused',
        fresh,
        message: `No saved ROM animation for ${names.join(', ')} — run a ROM build first, or unselect ${missing.length === 1 ? 'it' : 'them'}.`,
      }
    }
  }
  // A run that builds the ROM starts from scripts written NOW: after a studio
  // update the ones on disk are the old build's until someone saves the
  // character or runs Refresh assets, and the run would quietly miss what the
  // update fixed. Only when the ROM is rebuilt: rewriting the CSV under a saved
  // ROM animation (export-only) could describe frames that animation lacks.
  if (mode === 'rom-export' || mode === 'rom-only') {
    const { scriptsError } = await generateCharacterFiles({ data: { projectId, id } })
    if (scriptsError) {
      return {
        outcome: 'refused',
        message: 'The Daz scripts could not be written, so nothing was started.',
        description: scriptsError,
      }
    }
  }
  const dazOnly = isDazOnlyMode(mode)
  const result = await executeCharacterJobs({
    // Preserve row order — the jobs run top to bottom.
    data: {
      projectId,
      id,
      scenes,
      mode,
      // Skipping means no Houdini leg: the record must not name one, or a
      // reloaded window would restore a continuation nobody asked for.
      houdiniProjects: houdiniMode === 'skip' ? [] : houdiniProjects,
      houdiniMode,
      unrealProjects,
      unrealSets,
    },
  })
  run.begin({
    scenes,
    houdiniProjects: dazOnly || houdiniMode === 'skip' ? [] : houdiniProjects,
    // The scene scope the Houdini leg will export (→ the networks its task
    // cards name) — the continuation recomputes the same set.
    houdiniScenes: scenes,
    unrealProjects,
    unrealSets,
    unrealLocated: located,
    mode,
    // Whether the handoff STARTED Daz — the status line's opening word says
    // "opening Daz Studio" only when that is what is happening.
    dazLaunched: result.dazLaunched,
    // A Daz that was already up owes us a claim; the run watch waits for it.
    dazWasRunning: result.dazWasRunning,
  })
  return {
    outcome: 'started',
    leg: 'daz',
    scenes: result.scenes.length,
    dazWasRunning: result.dazWasRunning,
  }
}

/** What a caller without the panel may leave unsaid. */
export interface ExportRunRequest {
  mode?: RunChoice
  /** Linked scenes to run; omitted = the ones the mode has outstanding work
   *  for (what the panel pre-checks). */
  scenes?: ReadonlyArray<string>
  /** Linked Houdini projects; omitted = the ones importing a chosen scene. */
  houdiniProjects?: ReadonlyArray<string>
  houdiniMode?: HoudiniRunMode
  /** Linked Unreal projects to send to; omitted = none. */
  unrealProjects?: ReadonlyArray<string>
}

export type ExportRunPlan =
  | { ok: true; selection: ExportRunSelection; notes: Array<string> }
  | { ok: false; message: string }

/** Whether a `.hip` is on disk — a throwing probe must not mark a real
 *  project missing; only a definite "not there" does. */
const hipExists = (path: string): Promise<boolean> =>
  fileExists({ data: { path } }).catch(() => true)

/** A path the caller named → the linked spelling of it, or null. */
function linkedMatch(linked: ReadonlyArray<string>, asked: string): string | null {
  return linked.find((one) => normalizeSceneKey(one) === normalizeSceneKey(asked)) ?? null
}

/**
 * Turn a request into a full selection, by the export panel's own rules:
 *
 * - scenes default to the mode's outstanding work (`preCheckedScenes`), and a
 *   named scene the mode cannot run (unreadable `.duf`, hair switch off) is
 *   refused rather than dropped;
 * - Houdini projects default to the linked ones that import a chosen scene
 *   (`hipsForSelectedScenes` over the stored scans — a project nobody has
 *   scanned stays in, as it does in the panel), minus `.hip`s that are gone;
 * - the Unreal send is opt-in, and names the sets by the panel's rule: under
 *   "Skip Houdini" what the export folder holds, otherwise what the chosen
 *   projects declare they write — `[]` (the whole export folder) only when the
 *   studio cannot say, and a refusal when it knows the answer is "nothing".
 *
 * Reads only; starts nothing.
 */
export async function planExportRun(
  projectId: string,
  character: Character,
  linkedUnreal: ReadonlyArray<string>,
  request: ExportRunRequest,
): Promise<ExportRunPlan> {
  const id = character.id
  const mode = request.mode ?? 'rom-export'
  const dazOnly = isDazOnlyMode(mode)
  const notes: Array<string> = []
  const linkedScenes = [character.scenePath, ...character.extraScenes].filter(Boolean)

  // --- scenes
  const status = await fetchExecuteScenes({ data: { projectId, id } })
  let scenes: Array<string>
  if (request.scenes) {
    scenes = []
    for (const asked of request.scenes) {
      const match = linkedMatch(linkedScenes, asked)
      if (!match) return { ok: false, message: `Not a scene linked to this character: ${asked}` }
      const row = status.find((one) => normalizeSceneKey(one.scenePath) === normalizeSceneKey(match))
      if (row?.missing && mode !== 'houdini-only') {
        return { ok: false, message: `The Daz scene file can't be read: ${match}` }
      }
      if (mode === 'hair-only' && !sceneHairExportEnabled(character, match)) {
        return {
          ok: false,
          message: `"Export hair items" is off for ${stemOf(match)} — "Hair items only" runs only the scenes with that switch on.`,
        }
      }
      if (!scenes.includes(match)) scenes.push(match)
    }
    // Run order is the character's, not the caller's.
    scenes.sort((a, b) => linkedScenes.indexOf(a) - linkedScenes.indexOf(b))
  } else {
    const pre = preCheckedScenes(mode, status)
    scenes = linkedScenes.filter((scene) => pre.has(scene))
    notes.push(
      scenes.length > 0
        ? `Scenes chosen by the mode's outstanding work: ${scenes.map(stemOf).join(', ')}.`
        : 'No linked scene has outstanding work for this mode.',
    )
  }

  // --- Houdini
  let houdiniMode: HoudiniRunMode = request.houdiniMode ?? 'export-selected'
  let houdiniProjects: Array<string> = []
  const scans = dazOnly
    ? []
    : await fetchCachedHoudiniScans({ data: { projectId, id } }).catch(() => [])
  if (dazOnly) {
    if (request.houdiniProjects?.length && request.houdiniMode !== 'skip') {
      return {
        ok: false,
        message: `${mode === 'rom-only' ? 'ROM only' : 'Hair items only'} writes no export for Houdini to run on — leave the Houdini projects out.`,
      }
    }
    houdiniMode = 'skip'
  } else if (houdiniMode !== 'skip') {
    if (request.houdiniProjects) {
      for (const asked of request.houdiniProjects) {
        const match = linkedMatch(character.houdiniProjects, asked)
        if (!match) {
          return { ok: false, message: `Not a Houdini project linked to this character: ${asked}` }
        }
        if (!houdiniProjects.includes(match)) houdiniProjects.push(match)
      }
      const there = await Promise.all(houdiniProjects.map(hipExists))
      const gone = houdiniProjects.find((_, index) => !there[index])
      if (gone) return { ok: false, message: `The Houdini project file is gone: ${gone}` }
    } else if (scenes.length > 0) {
      const there = await Promise.all(character.houdiniProjects.map(hipExists))
      const present = character.houdiniProjects.filter((_, index) => there[index])
      const dth = await fetchSceneDthPaths({ data: { projectId, id } }).catch(
        (): Record<string, string> => ({}),
      )
      const dthFor = (scene: string): string => dth[normalizeSceneKey(scene)] ?? ''
      const byPath = new Map(scans.map((scan) => [scan.hipPath, scan.imports]))
      const chosen = hipsForSelectedScenes(
        // EVERY linked project is judged — one the scan never reached is
        // absent from the store, and leaving it out would drop it by omission.
        character.houdiniProjects.map((hipPath) => ({
          hipPath,
          imports: byPath.get(hipPath) ?? [],
        })),
        scenes.map(dthFor).filter(Boolean),
        new Set(present),
        linkedScenes
          .filter((scene) => !scenes.includes(scene))
          .map(dthFor)
          .filter(Boolean),
      )
      houdiniProjects = character.houdiniProjects.filter(
        (hip) => chosen.has(hip) && present.includes(hip),
      )
      if (houdiniProjects.length > 0) {
        notes.push(`Houdini projects chosen for those scenes: ${houdiniProjects.map(stemOf).join(', ')}.`)
      }
    }
  }

  // --- Unreal
  let unrealProjects: Array<string> = []
  let unrealSets: Array<string> = []
  let unrealLocated: Record<string, Record<string, string>> | undefined
  if (request.unrealProjects?.length) {
    for (const asked of request.unrealProjects) {
      const match = linkedMatch(linkedUnreal, asked)
      if (!match) return { ok: false, message: `Not an Unreal project linked to this project: ${asked}` }
      if (!unrealProjects.includes(match)) unrealProjects.push(match)
    }
    const sendable = !dazOnly && (houdiniMode === 'skip' || houdiniProjects.length > 0)
    if (!sendable) {
      return {
        ok: false,
        message: dazOnly
          ? `${mode === 'rom-only' ? 'ROM only' : 'Hair items only'} writes no export — there is nothing to send to Unreal.`
          : 'The Unreal send needs somewhere to send from: a Houdini project that exports, or houdiniMode "skip" to send the last export.',
      }
    }
    // The sets this run puts in play — null = the studio cannot name them.
    const declared = houdiniProjects.map((hip) => scans.find((scan) => scan.hipPath === hip))
    const scannedSets = [...new Set(scans.flatMap((scan) => scan.exportSets))].sort()
    const sendPlan = await fetchUnrealSendPlan({
      data: { projectId, id, extraSets: scannedSets },
    }).catch(() => null)
    unrealLocated = sendPlan?.located
    const sendSets: Array<string> | null =
      houdiniMode === 'skip'
        ? (sendPlan?.sets ?? null)
        : declared.some((scan) => scan === undefined)
          ? null
          : [...new Set(declared.flatMap((scan) => scan?.exportSets ?? []))].sort()
    if (sendSets !== null && sendSets.length === 0) {
      return {
        ok: false,
        message:
          houdiniMode === 'skip'
            ? 'Nothing in the export folder yet — there is no last export to send to Unreal.'
            : 'These Houdini projects write no export set, so this run produces nothing to send to Unreal.',
      }
    }
    unrealSets = sendSets ?? []
    if (sendSets === null) {
      notes.push(
        'The studio cannot name the export sets this run makes (a Houdini project is unscanned) — the Unreal send will hand over every set in the export folder.',
      )
    }
  }

  const selection: ExportRunSelection = {
    mode,
    scenes,
    houdiniProjects,
    houdiniMode,
    unrealProjects,
    unrealSets,
    unrealLocated,
  }
  if (isUnrealOnlyRun(selection)) {
    if (unrealProjects.length === 0) {
      return {
        ok: false,
        message:
          scenes.length === 0
            ? 'Nothing to run: no scene has outstanding work for this mode. Name the scenes to run them anyway.'
            : 'Nothing to run: Daz and Houdini are both skipped and no Unreal project was named.',
      }
    }
  } else if (scenes.length === 0) {
    return {
      ok: false,
      message:
        'Nothing to run: no scene has outstanding work for this mode. Name the scenes to run them anyway.',
    }
  } else if (mode === 'houdini-only' && houdiniProjects.length === 0) {
    return { ok: false, message: 'Nothing to run: "Skip Daz" was asked for and no Houdini project is in the run.' }
  }
  return { ok: true, selection, notes }
}
