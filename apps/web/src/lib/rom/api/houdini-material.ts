import { exists, mkdir, readDir, readTextFile, remove, stat } from '@tauri-apps/plugin-fs'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { z } from 'zod'

import * as storage from '../storage'
import { houdiniVersionFromInstall, matchingHoudiniDocsFolder } from '#/lib/houdini-version.ts'
import { HOUDINI_SCRIPTS_FOLDER } from '../houdini-jobs'
import { normalizePath } from '#/lib/path.ts'
import { stripTrailingSeparators } from '#/lib/path-trim.ts'
import { characterExportRoot, hipRefPrefixFor } from '#/lib/scene-subfolder.ts'
import { buildHoudiniPrefill, sceneDthPath } from '../houdini-jobs'
import { characterScenesRoot } from './execute'
import { normalizeRelFolder } from '../library'
import {
  HOUDINI_SCAN_FILE,
  emptyScanStore,
  freshScan,
  hdaLibraryKey,
  houdiniScanStoreJson,
  parseScanStore,
  renameScanEntry,
  scanCacheKey,
  withScanResults,
} from '../houdini-project-cache.ts'
import type { HoudiniScanStore } from '../houdini-project-cache.ts'
import { DTH_FPS } from '../houdini-defaults.ts'
import { markHoudiniScanning } from '../houdini-scan-progress.ts'
import { validateHoudiniProject } from '../houdini-validate.ts'
import type { HoudiniProjectProblem } from '../houdini-validate.ts'
import { charsRoot, locateCharacter, resolveProject } from './core'
import type { Character } from '@dth/rom'
import { materialUtilReportSchema } from './native-types.ts'
import type { MaterialScanProject, MaterialUtilReport } from './native-types.ts'
import { joinPath } from './core'
// The hython half, bundled as source and rewritten before every run (same
// self-repairing rule as 456.py: small, must track the app version, and needs
// no install ritual).
import materialUtilsScript from '../houdini-runtime/material_utils.py?raw'

// DazToHue material utilities — the studio half of the "Utils" panel.
//
// Reading what a DazToHueMaterial node holds requires `hou`, so the work runs
// under hython (`houdini-runtime/material_utils.py`); this module resolves the
// paths, writes the request, and parses the report — the usual split (resolve in
// TS, heavy work outside).
//
// Two measured facts the UI depends on, verified against DazToHue 2.5 rather
// than assumed (details in the Python's header):
//   * the node's multiparms are 0-BASED, and
//   * bakers reference their material and groups BY NAME, so a copy into a node
//     without those names imports cleanly and then bakes nothing.
// The second is why every transfer reports `missingMaterials` and why the dry
// run exists at all.

/**
 * The material-utility request/result files live beside `456.py` in app-data,
 * and every run gets its OWN pair.
 *
 * Fixed names looked tidier and were a race: two runs overlap easily (React
 * StrictMode double-fires the panel's scan effect in dev, and Rescan can be
 * clicked while a scan is in flight), and then the first run's cleanup deletes
 * the result the second run's hython had just written — which surfaces as the
 * baffling "hython wrote no result (exited with exit code: 0)", a process that
 * did everything right and left nothing behind.
 */
function runFiles(): {
  requestPath: string
  resultPath: string
  progressPath: string
  id: string
} {
  const id = crypto.randomUUID()
  return {
    id,
    requestPath: `material-util-${id}-request.json`,
    resultPath: `material-util-${id}-report.json`,
    progressPath: `material-util-${id}-progress.json`,
  }
}

const nodeRef = z.object({
  hipPath: z.string().min(1),
  nodePath: z.string().min(1),
})

const scanInput = z.object({
  /** The `.hip`/`.hiplc` files to scan (deduped by the caller). */
  hipPaths: z.array(z.string().min(1)),
  /** Which store the results are persisted to. With BOTH set it is that
   *  character's own store (in its `.dcsmeta` folder); otherwise the shared
   *  source store in app-data — see `scanStorePath`.
   *
   *  They also decide the EXPORT ROOT the scan judges broken import paths
   *  against (`scanExportRoot`): an unscoped scan is of projects belonging to no
   *  character, and has no root to rebuild a path from. */
  projectId: z.string().default(''),
  characterId: z.string().default(''),
  /** Ignore both cache layers and re-read every `.hip` with hython, storing the
   *  results as usual.
   *
   *  This is what the drawer's **Rescan** means, and without it that button
   *  could not do its job: the cache answers on path+mtime+export root+installed
   *  HDAs, so anything that changes a verdict WITHOUT touching those — a repair
   *  made in Houdini itself, a file the studio cannot stat, a scan that was
   *  simply wrong — left the user pressing a button that returned the same
   *  answer in ten milliseconds and looked broken. Not the default: every other
   *  caller wants the cache, which is the difference between opening this drawer
   *  instantly and starting hython every time. */
  force: z.boolean().default(false),
})

/**
 * Where a scan store lives.
 *
 * A character's own projects go with its other app data, so they travel with the
 * project folder and are pruned when a project is unlinked. Everything else —
 * the TEMPLATE projects setups get copied from, which usually sit outside any
 * character folder and get reused across characters — goes to one shared store
 * in app-data. Same file format (`houdini-project-cache.ts`), separate files, so
 * a character's cache never fills up with projects that aren't its own.
 */
async function scanStorePath(projectId: string, characterId: string): Promise<string> {
  if (projectId && characterId) {
    const project = await resolveProject(projectId)
    const location = await locateCharacter(charsRoot(project), characterId)
    if (location) {
      return joinPath(
        storage.characterMetaDir(project.path, location.relFolder, characterId),
        HOUDINI_SCAN_FILE,
      )
    }
  }
  return storage.dataPath(HOUDINI_SOURCE_SCAN_FILE)
}

/** The shared store for projects that belong to no character (Utils sources). */
const HOUDINI_SOURCE_SCAN_FILE = 'houdini-source-scans.json'

async function readScanStore(path: string): Promise<HoudiniScanStore> {
  try {
    if (await exists(path)) return parseScanStore(await readTextFile(path))
  } catch {
    // unreadable store — treat as empty; the scan below refills it
  }
  return emptyScanStore()
}

async function writeScanStore(path: string, store: HoudiniScanStore): Promise<void> {
  try {
    await mkdir(path.replace(/[\\/][^\\/]*$/, ''), { recursive: true })
    await storage.writeTextFileAtomic(path, houdiniScanStoreJson(store))
  } catch {
    // A cache that cannot be written is a cache miss next time, nothing worse.
  }
}

/** Pending store writes, per file — see {@link queueScanStoreWrite}. */
const scanStoreWrites = new Map<string, Promise<void>>()

/**
 * Serialize writes to one store file, each folding into a FRESH read.
 *
 * A scan holds the store open across a whole hython run (tens of seconds), so
 * two projects scanned concurrently — the sweep runs two workers — would each
 * write a store based on what it read at the start, and the last writer would
 * drop the other's entry. Re-reading at write time, in a per-file queue, makes
 * concurrent results append instead of overwrite. (Two WINDOWS can still race
 * on the shared source store — the atomic write keeps that to a lost entry,
 * never a corrupt file, and a lost entry is just a rescan later.)
 */
function queueScanStoreWrite(
  path: string,
  mutate: (store: HoudiniScanStore) => HoudiniScanStore,
): Promise<void> {
  const next = (scanStoreWrites.get(path) ?? Promise.resolve()).then(async () => {
    try {
      await writeScanStore(path, mutate(await readScanStore(path)))
    } catch {
      // The cache may never fail a scan — and a rejection here would also
      // poison the queue for every later write on this path. A write that
      // cannot be prepared is dropped; its entry is a rescan later.
    }
  })
  scanStoreWrites.set(path, next)
  return next
}

/**
 * The three transferable parts of a material setup.
 *
 * They are one setup, not three independent ones: a baker names its material
 * (`MI_Skin`) and its layers name UV channels (`uv_original`, `uv_geoshell`) as
 * plain text, so bakers copied without the slots that define those names — and
 * the UV channels that create them — import cleanly and bake nothing.
 */
export const MATERIAL_SECTIONS = ['materials', 'uvChannels', 'bakers'] as const
export type MaterialSection = (typeof MATERIAL_SECTIONS)[number]

/**
 * The skeleton node's three top-level tabs, transferred as whole subtrees.
 *
 * Unlike a material section (one multiparm list), each of these mixes flat
 * settings with nested lists — bone renames, reparents, physics-bone offsets —
 * so they copy WHOLESALE: appending 22 bone renames onto 22 existing ones would
 * make 44 rules, not a merged setup. Daz bone names are fixed per generation,
 * which is what makes the block reusable across characters at all.
 */
export const SKELETON_SECTIONS = ['general', 'skeleton', 'skinWeights'] as const
export type SkeletonSection = (typeof SKELETON_SECTIONS)[number]

/**
 * The occlusion node's transferable folders (`DazToHueOcclusion`).
 *
 * Same wholesale-subtree shape as the skeleton node's tabs. `Occlusion Culling`
 * is the substance — the manual attributes plus the Auto-Occlusion operation
 * list; `Visualise` is the node's viewport display state, offered because it is
 * part of "how this occlusion is set up" even though it renders nothing.
 *
 * The HDA's `Linking` folder is deliberately NOT transferable: it holds
 * parameter REFERENCES, and DTH node names are identical in every project, so a
 * copied reference would silently rebind to the target's own node.
 */
export const OCCLUSION_SECTIONS = ['visualise', 'culling'] as const
export type OcclusionSection = (typeof OCCLUSION_SECTIONS)[number]

/** The groom-occlusion node's folders (`DazToHueGroomOcclusion`) — a different
 *  setup from the character one, hence its own tab rather than a shared list. */
export const GROOM_OCCLUSION_SECTIONS = [
  'visualise',
  'options',
  'skin',
  'occlusionMask',
  'textureStamp',
] as const
export type GroomOcclusionSection = (typeof GROOM_OCCLUSION_SECTIONS)[number]

/** Which node kind a transfer targets — one panel tab each. */
export const NODE_KINDS = ['material', 'skeleton', 'occlusion', 'groomOcclusion'] as const
export type NodeKind = (typeof NODE_KINDS)[number]

/** Every kind's own section list, so a caller never has to branch on the kind.
 *  Mirrors `NODE_KINDS` in material_utils.py — the two must agree, and the
 *  boundary check in `transferMaterialSetup` is what proves a mismatch loudly
 *  instead of copying nothing. */
export const SECTIONS_BY_KIND: Record<NodeKind, ReadonlyArray<string>> = {
  material: MATERIAL_SECTIONS,
  skeleton: SKELETON_SECTIONS,
  occlusion: OCCLUSION_SECTIONS,
  groomOcclusion: GROOM_OCCLUSION_SECTIONS,
}

const transferInput = z.object({
  /** Which node kind this transfer is for — decides the valid `sections`. */
  nodeType: z.enum(NODE_KINDS).default('material'),
  source: nodeRef,
  /** One or more target nodes; several may live in the same project. */
  targets: z.array(nodeRef).min(1),
  /** Which parts of the setup to copy — at least one. Validated against the
   *  node kind below, so one kind's section can never reach another's run. */
  sections: z
    .array(
      z.enum([
        ...MATERIAL_SECTIONS,
        ...SKELETON_SECTIONS,
        ...OCCLUSION_SECTIONS,
        ...GROOM_OCCLUSION_SECTIONS,
      ]),
    )
    .min(1),
  /** Restrict the material slots (and the bakers naming them) to these slot
   *  names. Empty = every material. This is the selection that matters in
   *  practice: a user reuses "the same skin" or "that one dress", not a whole
   *  node — and skin slots merge identically across a Daz generation, while
   *  clothing only matches when the same asset is worn. */
  materials: z.array(z.string()).default([]),
  /** Point Daz-library texture paths at `$DAZ3D_LIB` instead of copying them
   *  absolute. The variable is the one the studio upserts into every configured
   *  `houdini.env` (storage/houdini-env.ts), so a rewritten setup keeps working
   *  when the library moves — or on a machine whose library is on another
   *  drive. Off copies the paths exactly as the source stored them. */
  useLibVar: z.boolean().default(true),
  /** true = the selected sections are wiped at the target first; false =
   *  append (material slots merge by name rather than duplicating). */
  replace: z.boolean(),
  /** true = report what WOULD happen and write nothing. */
  dryRun: z.boolean(),
})

/**
 * Resolve hython + the version-matched Houdini prefs folder.
 *
 * A near-twin of the resolution in `api/houdini.ts` (Generate project / Export
 * too). Deliberately NOT shared with them here: those two sit on the shipped
 * generate and export paths, and this feature is not a reason to touch either.
 * Matching prefs are mandatory for the same measured reason — hython inherits
 * the studio's environment, and resolving another version's (or no) prefs means
 * the DazToHue otls never load, so every DazToHueMaterial node would come back
 * as an unknown type and a scan would report an empty project.
 */
async function resolveHython(): Promise<{ hythonPath: string; houdiniPrefDir: string }> {
  const settings = await storage.getSettings()
  const installDir = settings.houdiniInstallFolder.trim()
  if (!installDir) {
    throw new Error(
      'Set the Houdini installation folder in Settings first — the material utilities run hython.',
    )
  }
  const hythonPath = joinPath(installDir.replace(/\\/g, '/'), 'bin/hython.exe')
  if (!(await exists(hythonPath))) {
    throw new Error(
      `hython was not found:\n${hythonPath}\nCheck the Houdini installation folder in Settings.`,
    )
  }
  const houdiniPrefDir = matchingHoudiniDocsFolder(installDir, [
    settings.houdiniDocsFolder,
    ...settings.extraHoudiniDocsFolders,
  ])
  if (!houdiniPrefDir) {
    const version = houdiniVersionFromInstall(installDir)
    throw new Error(
      version
        ? `The Houdini installation (${version}) has no matching documents folder — add "…\\Documents\\houdini${version}" as a Houdini documents folder in Settings.`
        : `Could not read a Houdini version from the installation folder:\n${installDir}\nPoint it at a versioned install (e.g. "…\\Houdini 22.0.368").`,
    )
  }
  return { hythonPath, houdiniPrefDir }
}

/**
 * '' when a material-utility op can run here, else WHY it cannot, in the words
 * {@link resolveHython} would have thrown.
 *
 * For flows that must decide up front rather than fail halfway: the rename
 * dialog asks before clearing anything, because a user whose projects can't be
 * repointed may want to fix Settings first and the clearing is not undoable.
 */
export async function houdiniUtilsReady(): Promise<string> {
  if (!isTauri()) return 'Repointing a Houdini project needs the desktop app (it runs hython).'
  try {
    await resolveHython()
    return ''
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/** What `_report_progress` in material_utils.py writes. */
const runProgressSchema = z.object({ step: z.number(), steps: z.number().positive() })

/** A run's progress file as a 0-100 percent, or null when it holds none. */
export function runProgressPercent(text: string): number | null {
  try {
    const { step, steps } = runProgressSchema.parse(JSON.parse(text))
    return Math.min(100, Math.max(0, Math.round((step / steps) * 100)))
  } catch {
    return null
  }
}

const PROGRESS_POLL_MS = 500

/** Poll a run's progress file until the returned stop function is called. The
 *  file does not exist until hython is up, and a missed read is simply the next
 *  tick's, so nothing here can fail the run. */
function watchRunProgress(path: string, onProgress: (percent: number) => void): () => void {
  let stopped = false
  let reading = false
  const poll = async () => {
    if (reading) return
    reading = true
    try {
      if (!(await exists(path))) return
      const percent = runProgressPercent(await readTextFile(path))
      if (percent !== null && !stopped) onProgress(percent)
    } catch {
      // mid-replace or already removed
    } finally {
      reading = false
    }
  }
  const id = setInterval(() => void poll(), PROGRESS_POLL_MS)
  return () => {
    stopped = true
    clearInterval(id)
  }
}

/** Write the script + request into app-data and run one operation. Only an op
 *  that reports progress (`refresh`) has any use for `onProgress`. */
async function runMaterialUtil(
  request: Record<string, unknown>,
  onProgress?: (percent: number) => void,
): Promise<MaterialUtilReport> {
  const { hythonPath, houdiniPrefDir } = await resolveHython()
  const dir = await storage.dataPath(HOUDINI_SCRIPTS_FOLDER)
  await mkdir(dir, { recursive: true })
  const scriptPath = joinPath(dir, 'material_utils.py')
  const files = runFiles()
  const requestPath = joinPath(dir, files.requestPath)
  const resultPath = joinPath(dir, files.resultPath)
  const progressPath = joinPath(dir, files.progressPath)
  await storage.writeTextFileAtomic(scriptPath, materialUtilsScript)
  await storage.writeTextFileAtomic(
    requestPath,
    JSON.stringify(onProgress ? { ...request, progressPath } : request, null, 2),
  )

  await sweepStaleRunFiles(dir)

  const stopWatching = onProgress ? watchRunProgress(progressPath, onProgress) : undefined
  try {
    // Never a bare invoke<T>() cast — the report crosses Python → serde → here,
    // and the shared fixture (contracts/material-util-report.json) pins all three.
    const report = materialUtilReportSchema.parse(
      await invoke('run_houdini_material_util', {
        request: { hythonPath, scriptPath, requestPath, resultPath, houdiniPrefDir },
      }),
    )
    if (!report.ok) throw new Error(report.error || 'The material utility failed.')
    return report
  } finally {
    stopWatching?.()
    // In a `finally`, not on the success path: a failed run's files are exactly
    // the ones nobody will ever look at again, and per-run names mean a leak
    // here accumulates instead of being overwritten.
    await Promise.all(
      [requestPath, resultPath, progressPath].map(async (path) => {
        try {
          if (await exists(path)) await remove(path)
        } catch {
          // locked — the age sweep above collects it on a later run
        }
      }),
    )
  }
}

/**
 * Drop material-utility run files left behind by a crash.
 *
 * ONLY files older than {@link STALE_RUN_MS}: a run still in flight owns files
 * that are seconds old, and deleting those would recreate the very race the
 * per-run names removed. An app-generated file that nothing collects is how a
 * disk fills, so this is the bound.
 */
const STALE_RUN_MS = 60 * 60 * 1000

async function sweepStaleRunFiles(dir: string): Promise<void> {
  try {
    const entries = await readDir(dir)
    const cutoff = Date.now() - STALE_RUN_MS
    await Promise.all(
      entries
        .filter((entry) => entry.isFile && /^material-util-.*\.json$/.test(entry.name))
        .map(async (entry) => {
          const path = joinPath(dir, entry.name)
          try {
            const info = await stat(path)
            const changed = info.mtime?.getTime() ?? info.birthtime?.getTime() ?? 0
            if (changed && changed < cutoff) await remove(path)
          } catch {
            // vanished or locked — nothing to do
          }
        }),
    )
  } catch {
    // the folder may not exist yet on a first run
  }
}

/**
 * Every DazToHueMaterial node in the given projects.
 *
 * One hython process opens the files in turn — starting it costs far more than
 * a single extra `.hip`, so the panel scans in batches rather than per project.
 * An unreadable project comes back as `ok: false` with its reason instead of
 * failing the whole scan.
 */
export async function scanHoudiniMaterials({
  data,
}: {
  data: unknown
}): Promise<Array<MaterialScanProject>> {
  const { hipPaths, projectId, characterId, force } = scanInput.parse(data)
  if (hipPaths.length === 0) return []
  if (!isTauri()) {
    throw new Error('Scanning Houdini projects needs the desktop app (it runs hython).')
  }
  // Resolved HERE rather than taken from the caller: three call sites reach this
  // (the drawer, its cached-first open, the background sweep) and a forgotten
  // argument would silently cost the relocation repair — the failure mode being
  // a card that cheerfully reports "all resolve" over a dead project.
  const exportRoot = await scanExportRoot(projectId, characterId)
  // Serve unchanged files from cache and only send the rest to hython. When
  // everything is cached this returns without starting a process at all —
  // reopening the drawer on projects nobody touched is then instant.
  //
  // TWO layers, one key (`scanKey`): the in-memory Map answers within a session,
  // the on-disk store survives a restart and is shared between windows. The disk
  // read costs one small JSON; the miss it saves costs a whole hython start.
  // The persistent layer must never be able to FAIL a scan: it is an
  // optimisation, and a broken cache degrading to "no cache" is correct where
  // degrading to "no scan" is not. (Learned the hard way — an unguarded store
  // path resolution took the Utils drawer's whole project list down with it.)
  let storePath = ''
  let stored = emptyScanStore()
  try {
    storePath = await scanStorePath(projectId, characterId)
    stored = await readScanStore(storePath)
  } catch {
    storePath = ''
  }
  // ONE fingerprint for the whole batch: read per hip it could straddle an
  // install finishing mid-scan and file two projects under different vocabularies.
  const tooling = await installedHdaKey()
  const keys = await Promise.all(hipPaths.map((hipPath) => scanKey(hipPath, exportRoot, tooling)))
  const cached = new Map<string, MaterialScanProject>()
  const stale: Array<string> = []
  hipPaths.forEach((hipPath, i) => {
    const key = keys[i]
    // `force` skips BOTH layers, not just the disk one: the in-memory Map would
    // otherwise answer for the rest of the session and a second Rescan would go
    // back to doing nothing.
    const hit = force ? null : ((key ? scanCache.get(key) : undefined) ?? freshScan(stored, hipPath, key))
    if (hit) cached.set(hipPath, hit)
    else stale.push(hipPath)
  })
  if (stale.length === 0) {
    return hipPaths.map((p) => cached.get(p)).filter((p): p is MaterialScanProject => Boolean(p))
  }

  // Identical scans already in flight are SHARED rather than started again: a
  // scan costs a whole hython start plus seconds per `.hip`, and the panel can
  // easily ask twice (React StrictMode double-fires its effect in dev, and
  // Rescan is clickable while one is running). Deliberately scans only —
  // a transfer is not idempotent and must never be coalesced.
  // Keyed on the export root too, for the same reason `scanKey` is: two scans of
  // one file against different roots are different questions.
  const key = JSON.stringify([exportRoot, stale])
  const running = inFlightScans.get(key)
  const pending =
    running ??
    // `exportDir` lets the scan's dry `_repair_import_refs` see the SAME
    // relocation repair a real repath would make — without it the scan reports
    // nothing broken for a moved export root, and `planRepath` then offers no
    // target, which disables the very action that would fix it.
    runMaterialUtil({ op: 'scan', hipPaths: stale, exportDir: exportRoot })
      .then((report) => report.projects)
      .finally(() => {
        inFlightScans.delete(key)
      })
  if (!running) inFlightScans.set(key, pending)
  // Only `stale` is marked, never `cached` — a cache hit starts no process and
  // returned above, so spinning its card would flicker on every page load and
  // teach the eye to ignore the spinner. Held until the RESULT IS STORED, not
  // merely returned: releasing at `await pending` leaves a window where the
  // spinner is gone and the badge still shows the previous verdict.
  const releaseScanning = markHoudiniScanning(stale)
  try {
    const fresh = await pending

    // Re-key AFTER the scan: hython read the file at that moment, so the mtime
    // taken before it is the one this result describes. Only ok results are
    // cached — a failure is a reason to look again, not a fact to remember.
    const persist: Array<{ hipPath: string; key: string; project: MaterialScanProject }> = []
    fresh.forEach((project) => {
      const i = hipPaths.findIndex((p) => normalizePath(p) === normalizePath(project.hipPath))
      const cacheAt = i >= 0 ? keys[i] : ''
      if (cacheAt && project.ok) {
        cacheScan(cacheAt, project)
        persist.push({ hipPath: hipPaths[i], key: cacheAt, project })
      }
    })
    if (persist.length > 0 && storePath) {
      await queueScanStoreWrite(storePath, (store) =>
        withScanResults(store, persist, new Date().toISOString()),
      )
    }

    const byPath = new Map(fresh.map((p) => [normalizePath(p.hipPath).toLowerCase(), p]))
    return hipPaths
      .map((p) => cached.get(p) ?? byPath.get(normalizePath(p).toLowerCase()))
      .filter((p): p is MaterialScanProject => Boolean(p))
  } finally {
    // A THROWN scan has to clear the spinner too — a card left spinning forever
    // is the worst of the three states, because it reads as "still working".
    releaseScanning()
  }
}

/** Scans in flight, keyed by their file list — see {@link scanHoudiniMaterials}. */
const inFlightScans = new Map<string, Promise<Array<MaterialScanProject>>>()

/**
 * How many hython processes a background sweep may run at once.
 *
 * Not unbounded, even though the projects are independent: each one is a whole
 * Houdini interpreter loading the DazToHue otls, so a character with five
 * projects would spike five of them the first time its page is opened. Two keeps
 * the machine usable while the user carries on working — which is the entire
 * point of scanning in the background rather than on demand.
 */
const BACKGROUND_SCAN_CONCURRENCY = 2

/** Characters whose background sweep is already running — a second trigger (the
 *  route's focus refetch, a fast re-navigation) joins it instead of starting
 *  another set of hython processes. */
const sweeps = new Map<string, Promise<void>>()

const characterScopeInput = z.object({
  projectId: z.string().min(1),
  id: z.string().min(1),
})

/**
 * Scan this character's own Houdini projects in the background, filling the
 * store the cards and the Utils drawer read.
 *
 * Fire-and-forget: it resolves when the sweep is done, but every caller is
 * expected to ignore that — the results land in the store, and the UI reads the
 * store. Anything that goes wrong (no Houdini configured, an unreadable `.hip`)
 * stays silent here; a background job must never toast at somebody who didn't
 * ask for it. The Utils drawer is where problems are reported and repaired.
 *
 * **Only projects INSIDE the character folder.** A `.hip` the user linked from
 * their own tree is theirs: the studio has no `$JOB` expectation for it, cannot
 * repair it, and scanning it would cost a hython start to produce a verdict
 * nobody can act on.
 *
 * Already-fresh projects cost nothing — `scanHoudiniMaterials` short-circuits on
 * the mtime key before starting a process — so calling this on every character
 * page load is cheap once the cache is warm.
 */
export async function scanCharacterHoudiniProjects({ data }: { data: unknown }): Promise<void> {
  const { projectId, id } = characterScopeInput.parse(data)
  if (!isTauri()) return
  const running = sweeps.get(`${projectId}|${id}`)
  if (running) return running
  const sweep = (async () => {
    try {
      const { character, charFolder } = await prefillContext({ projectId, id })
      const inside = character.houdiniProjects.filter((hip) => insideFolder(hip, charFolder))
      // Prune first, so unlinking a project drops its entry even when nothing
      // needs re-scanning. The keep-list is everything still LINKED, not just
      // what the sweep scans: the drawer stores its own scans of outside-folder
      // links here too, and pruning those would throw away an earned scan of a
      // project the character still uses.
      const storePath = await scanStorePath(projectId, id)
      await queueScanStoreWrite(storePath, (store) =>
        withScanResults(store, [], new Date().toISOString(), character.houdiniProjects),
      )
      // A worker pool at the concurrency cap — as one project finishes the next
      // starts, rather than waiting for a whole batch. Each trip goes through
      // `scanHoudiniMaterials`, so the mtime short-circuit, the in-flight
      // coalescing and the store write all still apply.
      let next = 0
      const worker = async (): Promise<void> => {
        const i = next++
        if (i >= inside.length) return
        await scanHoudiniMaterials({
          data: { hipPaths: [inside[i]], projectId, characterId: id },
        }).catch(() => [])
        return worker()
      }
      await Promise.all(
        Array.from({ length: Math.min(BACKGROUND_SCAN_CONCURRENCY, inside.length) }, worker),
      )
    } catch {
      // Silent by design — see the doc comment.
    } finally {
      sweeps.delete(`${projectId}|${id}`)
    }
  })()
  sweeps.set(`${projectId}|${id}`, sweep)
  return sweep
}

/** Whether `hip` lives inside `folder` (separator- and case-insensitive). */
function insideFolder(hip: string, folder: string): boolean {
  // path-trim, not /\/+$/ — that regex shape is the polynomial-ReDoS CodeQL
  // alert this repo has reintroduced twice already (.ai/gotchas.md).
  const norm = (p: string) => stripTrailingSeparators(p.trim().replace(/\\/g, '/').toLowerCase())
  const root = norm(folder)
  return root !== '' && norm(hip).startsWith(`${root}/`)
}

/**
 * The transfer sources used most recently, newest first — the drawer's shortcut
 * row. Entries whose file no longer exists are dropped by the storage layer, so
 * what comes back is always openable.
 */
export async function fetchHoudiniSourceRecents(): Promise<Array<storage.HoudiniSourceRecent>> {
  if (!isTauri()) return []
  try {
    return await storage.listHoudiniSources()
  } catch {
    // A convenience row: a store that cannot be read costs the shortcut, never
    // the drawer around it.
    return []
  }
}

const rememberSourceInput = z.object({ hipPath: z.string().min(1) })

/** Record a `.hip` as the source just used. Best-effort by construction — see
 *  the storage module on why this one does not get the CAS treatment. */
export async function rememberHoudiniSource({ data }: { data: unknown }): Promise<void> {
  const { hipPath } = rememberSourceInput.parse(data)
  if (!isTauri()) return
  try {
    await storage.rememberHoudiniSource(hipPath, new Date().toISOString())
  } catch {
    // Losing a shortcut must never surface as a failed transfer.
  }
}

/**
 * Drop a `.hip` from the shortcut row.
 *
 * The row fills itself from every source ever picked — including the one-off
 * look — so it needs a way out. Deliberately NOT a file operation: the entry is
 * a remembered path and nothing else, the `.hip` is untouched, and picking it
 * again puts it back at the top. This one DOES surface its failure, unlike
 * `rememberHoudiniSource`: the user asked for it, so a silent no-op would read
 * as a broken button.
 */
export async function forgetHoudiniSource({ data }: { data: unknown }): Promise<void> {
  const { hipPath } = rememberSourceInput.parse(data)
  if (!isTauri()) return
  await storage.forgetHoudiniSource(hipPath)
}

/**
 * The character's projects as the store has them — no hython, no waiting.
 *
 * This is what the Utils drawer opens on: it reads what the background sweep
 * and the drawer's own previous scans left, and scans only what the store
 * doesn't cover — it never WAITS on the sweep, because a sweep is not
 * guaranteed to deliver (no Houdini configured, a project outside the
 * character folder — the sweep skips those by design, see
 * {@link scanCharacterHoudiniProjects}, but the drawer's scan of one lands
 * here too, so the next open is served from the store).
 *
 * Stale entries are skipped rather than served: a `.hip` saved in Houdini since
 * the last sweep has a new mtime, so it simply isn't in the answer, and the
 * caller sees it as "not scanned yet" while the sweep catches up.
 */
export async function fetchCachedHoudiniScans({
  data,
}: {
  data: unknown
}): Promise<Array<MaterialScanProject>> {
  const { projectId, id } = characterScopeInput.parse(data)
  if (!isTauri()) return []
  try {
    const { character } = await prefillContext({ projectId, id })
    const stored = await readScanStore(await scanStorePath(projectId, id))
    // The same key the scan that wrote these entries used — export root
    // included, so a moved root reads as "not scanned yet" rather than serving
    // the pre-move verdict.
    const exportRoot = await scanExportRoot(projectId, id)
    // Installed HDAs too — a verdict phrased in an older DazToHue's vocabulary
    // ("your version has no pose_asset_csv_file_path") outlives the install that
    // made it true, and this reader feeds the drawer that would show it.
    const tooling = await installedHdaKey()
    const hits = await Promise.all(
      character.houdiniProjects.map(async (hipPath) =>
        freshScan(stored, hipPath, await scanKey(hipPath, exportRoot, tooling)),
      ),
    )
    return hits.filter((p): p is MaterialScanProject => p !== null)
  } catch {
    return []
  }
}

/**
 * Move a character's stored scan to a project's NEW path after a rename.
 *
 * Lives here because this module owns the store (its path, its read/write
 * queue); the rename itself is in `api/houdini.ts` and calls in. Goes through
 * the same serialized write as a scan does, so a rename during a sweep folds in
 * rather than overwriting it.
 */
export async function followRenamedScan(
  projectId: string,
  characterId: string,
  fromHip: string,
  toHip: string,
): Promise<void> {
  const storePath = await scanStorePath(projectId, characterId)
  await queueScanStoreWrite(storePath, (store) => renameScanEntry(store, fromHip, toHip))
  // The in-memory layer is keyed the same way and would keep answering for the
  // old path — and, worse, answer NOTHING for the new one while the store has
  // the entry. Cheapest correct move: forget it, the store still has it.
  scanCache.clear()
}

/** One project's stored verdict, for the character page's cards. */
export interface HoudiniProjectStatus {
  hipPath: string
  /** false only when a scan EXISTS and found something wrong — an unscanned
   *  project is never reported as unhealthy (see `validateHoudiniProject`). */
  ok: boolean
  /** Tooltip text; '' when healthy or not scanned yet. */
  summary: string
  /** Whether a scan has been stored for this project at all. */
  scanned: boolean
}

/**
 * The stored verdict for each of a character's Houdini projects — read only, no
 * hython. Projects outside the character folder are reported as unscanned:
 * nothing scans them, so nothing can judge them.
 */
export async function fetchHoudiniProjectStatus({
  data,
}: {
  data: unknown
}): Promise<Array<HoudiniProjectStatus>> {
  const { projectId, id } = characterScopeInput.parse(data)
  if (!isTauri()) return []
  try {
    const { character, charFolder, finalExportAbs } = await prefillContext({ projectId, id })
    const roots = { exportRoot: character.exportPath, finalExportDir: finalExportAbs }
    const stored = await readScanStore(await scanStorePath(projectId, id))
    // Export root in the key, like every other reader of this store: a card must
    // not badge a project "healthy" off a verdict measured against the folder the
    // exports USED to live in. A moved root reads as unscanned until the sweep
    // catches up, which is the honest answer.
    const exportRoot = await scanExportRoot(projectId, id)
    const tooling = await installedHdaKey()
    return Promise.all(
      character.houdiniProjects.map(async (hipPath) => {
        const scan = insideFolder(hipPath, charFolder)
          ? freshScan(stored, hipPath, await scanKey(hipPath, exportRoot, tooling))
          : null
        const health = validateHoudiniProject(scan, charFolder, roots)
        return { hipPath, ok: health.ok, summary: health.summary, scanned: scan !== null }
      }),
    )
  } catch {
    return []
  }
}

/** One linked project as the checks see it: the scan it was judged on and
 *  everything {@link validateHoudiniProject} found. */
export interface HoudiniProjectReport {
  hipPath: string
  /** null = no CURRENT scan stored (never scanned, or saved since). */
  scan: MaterialScanProject | null
  /** Empty for an unscanned project too — absence of data is not a fault. */
  problems: Array<HoudiniProjectProblem>
}

/** A character's linked projects with the folders they are judged against. */
export interface HoudiniProjectReports {
  /** The character folder — what every project's `$JOB` has to be. */
  characterFolder: string
  /** Where this character's Daz exports live (what the imports must read). */
  exportRoot: string
  /** Where Houdini's own export goes (what the export nodes must write). */
  finalExportDir: string
  projects: Array<HoudiniProjectReport>
}

const projectReportsInput = characterScopeInput.extend({
  /** true = scan whatever the store has no current answer for (hython). */
  rescan: z.boolean().default(false),
})

/**
 * Every linked project with its scan and its findings — the Utils drawer's
 * view as DATA, for a caller that is not the drawer (the MCP tools).
 *
 * {@link fetchHoudiniProjectStatus} answers the card ("healthy or not, one
 * tooltip line") and swallows every failure, because a card must never toast.
 * This one is asked for on purpose, so it THROWS — a caller that asked "what is
 * wrong with this project" must not read "nothing" off a missing Houdini.
 *
 * Covers projects linked from OUTSIDE the character folder as well, like the
 * drawer does: the background sweep skips those, but a scan one was given
 * (here with `rescan`, or by the drawer) is stored and served.
 */
export async function fetchHoudiniProjectReports({
  data,
}: {
  data: unknown
}): Promise<HoudiniProjectReports> {
  const { projectId, id, rescan } = projectReportsInput.parse(data)
  if (!isTauri()) {
    throw new Error('Reading Houdini project scans needs the desktop app.')
  }
  const { character, charFolder, finalExportAbs } = await prefillContext({ projectId, id })
  const roots = { exportRoot: character.exportPath, finalExportDir: finalExportAbs }
  if (rescan && character.houdiniProjects.length > 0) {
    // Through the one scan entry point: current projects are served from the
    // cache without starting hython, and every result lands in the store.
    await scanHoudiniMaterials({
      data: { hipPaths: character.houdiniProjects, projectId, characterId: id },
    })
  }
  const stored = await readScanStore(await scanStorePath(projectId, id))
  const exportRoot = await scanExportRoot(projectId, id)
  const tooling = await installedHdaKey()
  const projects = await Promise.all(
    character.houdiniProjects.map(async (hipPath) => {
      const scan = freshScan(stored, hipPath, await scanKey(hipPath, exportRoot, tooling))
      return { hipPath, scan, problems: validateHoudiniProject(scan, charFolder, roots).problems }
    }),
  )
  return { characterFolder: charFolder, ...roots, projects }
}

/**
 * Scanned projects, keyed by {@link scanKey} (path + mtime + export root).
 *
 * Opening a `.hip` costs tens of seconds, and the drawer is built for REPEATED
 * use — pick a template, transfer, come back. Re-reading a file that hasn't
 * changed since the last look is the single most wasteful thing this feature
 * did. The mtime is most of the invalidation: a transfer rewrites the target, so
 * its next scan misses and re-reads exactly the file that changed while its
 * neighbours stay cached. It is not ALL of it — see `scanKey` for the part of a
 * verdict that lives outside the file.
 */
const scanCache = new Map<string, MaterialScanProject>()

/** Bounded so a long session can't grow it without limit (app-generated state
 *  needs a ceiling). Oldest-inserted goes first — Map preserves insertion order. */
const SCAN_CACHE_MAX = 64

function cacheScan(key: string, project: MaterialScanProject): void {
  scanCache.set(key, project)
  while (scanCache.size > SCAN_CACHE_MAX) {
    const oldest = scanCache.keys().next().value
    if (oldest === undefined) break
    scanCache.delete(oldest)
  }
}

/**
 * The stat half of {@link scanCacheKey} — '' when the file can't be stat'd,
 * which means "don't cache": an unreadable path must be re-attempted, not
 * remembered as broken. The key FORMAT lives in the pure cache module (where it
 * is tested), not here; this only supplies the mtime.
 */
async function scanKey(hipPath: string, exportRoot: string, tooling = ''): Promise<string> {
  try {
    const info = await stat(hipPath)
    return scanCacheKey(hipPath, info.mtime?.getTime(), exportRoot, tooling)
  } catch {
    return ''
  }
}

/**
 * Fingerprint of the operator libraries hython will load for a scan — the
 * `otls/` folder of the SAME prefs directory {@link resolveHython} pairs with the
 * install, since that pairing is what decides which DazToHue a scan speaks.
 *
 * Resolved per call rather than memoized: a user who installs a DazToHue release
 * (or drops a library in by hand) does it WHILE the app is open, and a value
 * cached for the session would reintroduce exactly the staleness this fixes. It
 * costs one readDir plus a stat per library — nothing beside the store read it
 * sits next to, and nothing at all beside the hython start it protects.
 *
 * Every failure is '': no Houdini configured, no matching prefs folder, no
 * `otls/` yet. That is not a fallback to "assume unchanged" — '' is itself a key
 * component, so the day the studio CAN read the folder the key changes and every
 * entry judged blind is rescanned.
 */
async function installedHdaKey(): Promise<string> {
  try {
    const { houdiniPrefDir } = await resolveHython()
    const otls = joinPath(houdiniPrefDir.replace(/\\/g, '/'), 'otls')
    const entries = await readDir(otls)
    const libraries = await Promise.all(
      entries
        .filter((entry) => entry.isFile && /\.(hda|otl)$/i.test(entry.name))
        .map(async (entry) => {
          const info = await stat(joinPath(otls, entry.name)).catch(() => null)
          return { name: entry.name, mtimeMs: info?.mtime?.getTime(), size: info?.size }
        }),
    )
    return hdaLibraryKey(libraries)
  } catch {
    return ''
  }
}

/**
 * The character's CURRENT export root, for the scan that judges its projects —
 * '' for an unscoped scan (the shared Utils source store: template projects
 * belong to no character, so there is no root to rebuild a path from).
 *
 * DERIVED the way the save derives it (`characterExportRoot`), not read off the
 * stored `exportPath`: this answers "where would the exports be now", which is
 * what a broken path has to be rebuilt against. Best-effort — an unresolvable
 * character degrades to '', which costs the relocation repair and nothing else.
 */
async function scanExportRoot(projectId: string, characterId: string): Promise<string> {
  if (!projectId || !characterId) return ''
  try {
    const project = await resolveProject(projectId)
    const location = await locateCharacter(charsRoot(project), characterId)
    // Only a character that OWNS a folder has one — a loose root-level
    // definition would resolve to the library's own, shared with every other.
    if (!location?.relFolder) return ''
    return characterExportRoot(location.folderAbs, project.houdiniSubdir)
  } catch {
    return ''
  }
}

/** What a step of the drawer's Fix issues run adds to its request. */
const chainInput = {
  /** An earlier step of the same run took the backup — keep that copy, so an
   *  undo goes back to before the whole run. */
  keepBackup: z.boolean().optional(),
  /** Dry run only: an earlier step would have repaired `$JOB`. */
  assumeJob: z.boolean().optional(),
}

/** The chain fields that were actually given, so other callers' requests stay
 *  as they were. */
function chainFields(input: {
  only?: ReadonlyArray<string>
  keepBackup?: boolean
  assumeJob?: boolean
}): Record<string, unknown> {
  return {
    ...(input.only ? { only: input.only } : {}),
    ...(input.keepBackup ? { keepBackup: true } : {}),
    ...(input.assumeJob ? { assumeJob: true } : {}),
  }
}

const defaultsInput = z.object({
  ...chainInput,
  /** The values to repair. Omitted = all of them. */
  only: z.array(z.enum(['job', 'fps', 'range', 'dicktator'])).min(1).optional(),
  targets: z
    .array(
      z.object({
        hipPath: z.string().min(1),
        /** The folder `$JOB` should carry — the CHARACTER folder, the same
         *  value `create_houdini_project` bakes into a new project. */
        jobDir: z.string().min(1),
      }),
    )
    .min(1),
  /** true = report what WOULD change and write nothing. */
  dryRun: z.boolean(),
})

/**
 * Repoint each project's `$JOB` at the folder the studio expects, and put its
 * timeline on the pipeline's FPS.
 *
 * Both are scene state saved with the `.hip`, so an EXISTING project keeps
 * whatever it was created with — v0.64 fixed `$JOB` only for newly generated
 * ones, and the FPS is set by DazToHue's import node only when it LOADS the
 * files. This is that migration: without it, a hand-picked export path in an old
 * project keeps coming back absolute (Houdini collapses a path above `$HIP` to a
 * variable only when it sits under `$JOB`, and the old value sat BELOW the
 * exports), and a scene left on Houdini's 24 fps puts every imported ROM frame
 * between two of its own.
 *
 * The FPS is sent from here rather than named in the Python, so {@link DTH_FPS}
 * stays the single place the studio states what the pipeline runs at. Each value
 * is compared separately on the other side — a project needing only one gets
 * only that one written.
 *
 * Writes a `.hip`, so it carries the transfer's guarantees: a dry run that
 * changes nothing, and one rolling backup beside Houdini's own before any save.
 * A project already correct is reported and left untouched.
 */
export async function repairHoudiniDefaults({
  data,
}: {
  data: unknown
}): Promise<MaterialUtilReport> {
  const { targets, dryRun, ...chain } = defaultsInput.parse(data)
  if (!isTauri()) {
    throw new Error('Repairing Houdini project settings needs the desktop app (it runs hython).')
  }
  return runMaterialUtil({
    op: 'defaults',
    targets: targets.map((target) => ({ ...target, fps: DTH_FPS })),
    dryRun,
    ...chainFields(chain),
  })
}

const repathInput = z.object({
  ...chainInput,
  /** The parts to run. Omitted = all of them. */
  only: z.array(z.enum(['paths', 'imports', 'textures'])).min(1).optional(),
  targets: z
    .array(
      z.object({
        hipPath: z.string().min(1),
        /** The `$JOB` the project must ALREADY carry. The Python refuses a
         *  mismatch rather than repathing against a stale root — see below. */
        jobDir: z.string().min(1),
      }),
    )
    .min(1),
  /** Whose projects these are. The character's export root — the fallback donor
   *  for an import path whose whole folder moved — is resolved HERE from it
   *  (`scanExportRoot`) rather than passed in, because the SCAN derives it the
   *  same way and the two must agree: `_project_ref_info` promises the tab can
   *  never name a number the run then doesn't deliver, and two spellings of
   *  "the export root" is exactly how that promise breaks. Optional — without a
   *  scope there is no root, and the relocation repair simply doesn't apply. */
  projectId: z.string().default(''),
  characterId: z.string().default(''),
  dryRun: z.boolean(),
})

/**
 * Make a project's stored references portable, and rebuild broken ones.
 *
 * The other half of the `$JOB` story: {@link repairHoudiniDefaults} fixes what
 * the user picks AFTERWARDS, this fixes what is already stored. Every absolute
 * reference under `$HIP` / `$JOB` / `$DAZ3D_LIB` is rewritten relative to it,
 * and any DazToHue import path whose file is missing is rebuilt — from a sibling
 * that still resolves, or failing that from the character's export root (only
 * ever when the derived file actually exists).
 *
 * That second donor is what carries a project across the export-root move:
 * when the whole folder relocates, the import paths break TOGETHER, so no
 * sibling survives to point at the new location — and the character's own export
 * root is the one thing that still knows where the files went.
 *
 * **`$JOB` must already be correct.** `jobDir` is the value the caller expects,
 * and the Python REFUSES a project whose `$JOB` differs — collapsing against a
 * stale root would bake the old project folder into every path it touched. The
 * panel gates the action on the same condition, so the refusal is a backstop
 * rather than the normal way to find out.
 *
 * Writes a `.hip`, so it carries the same guarantees as the transfer: a dry run
 * that changes nothing and reports exactly what a real run would do, and one
 * rolling backup beside Houdini's own before any save.
 */
export async function repathHoudiniReferences({
  data,
}: {
  data: unknown
}): Promise<MaterialUtilReport> {
  const { targets, projectId, characterId, dryRun, ...chain } = repathInput.parse(data)
  if (!isTauri()) {
    throw new Error('Repathing Houdini references needs the desktop app (it runs hython).')
  }
  // One derivation, shared with the scan — see `projectId` on the input.
  const exportDir = await scanExportRoot(projectId, characterId)
  return runMaterialUtil({
    op: 'repath',
    targets: targets.map(({ hipPath, jobDir }) => ({ hipPath, jobDir, exportDir })),
    dryRun,
    ...chainFields(chain),
  })
}

const retargetInput = z.object({
  /** The linked `.hip` files to follow the rename into. */
  hipPaths: z.array(z.string().min(1)).min(1),
  /** The character's export base name before and after the rename
   *  (`exporterFigureName` — what every exported file's name is built from). */
  nameFrom: z.string().min(1),
  nameTo: z.string().min(1),
  /** `import_character_name`'s value before and after (`characterSlug`). */
  slugFrom: z.string().default(''),
  slugTo: z.string().default(''),
  /** The character folder before and after — a rename MOVES it, so absolute
   *  references into it name a folder that no longer exists. */
  folderFrom: z.string().default(''),
  folderTo: z.string().default(''),
  dryRun: z.boolean(),
})

/**
 * Follow a character rename through each project's stored references.
 *
 * The third `$JOB`-adjacent op, and the one that cannot be either of the other
 * two: {@link repairHoudiniDefaults} fixes what the user picks afterwards,
 * {@link repathHoudiniReferences} repairs a break — and may only ever write a
 * path whose file it has VERIFIED — while a rename leaves nothing to verify.
 * The old export set is wiped as part of the rename and the new one does not
 * exist until the user re-exports, which is exactly why the paths have to be
 * written on the strength of what the studio just did rather than on what is
 * on disk.
 *
 * Two swaps per reference (the Python's `_retarget_value`): the character
 * FOLDER on an exact prefix match, and the export BASE NAME on the last path
 * segment — one rule that covers `<name>.dth`, `<name>_Summertide.abc`,
 * `<name>_experimental_rom.fbx`, `<name>_pose_asset.csv`,
 * `<name>_Hair_<item>_grooms.abc` and the final export tree's own `export/<name>/`
 * folder. Plus `import_character_name`, which the HDA concatenates onto
 * `export_directory` to build its OUTPUT folder — overwritten only while it
 * still says the old name, never when the user typed their own.
 *
 * Writes a `.hip`, so it carries the same guarantees as its neighbours: a dry
 * run that changes nothing, and one rolling backup before any save.
 */
export async function retargetHoudiniReferences({
  data,
}: {
  data: unknown
}): Promise<MaterialUtilReport> {
  const input = retargetInput.parse(data)
  if (!isTauri()) {
    throw new Error('Following a rename into a Houdini project needs the desktop app (it runs hython).')
  }
  const { hipPaths, dryRun, ...rename } = input
  return runMaterialUtil({
    op: 'retarget',
    targets: hipPaths.map((hipPath) => ({ hipPath, ...rename })),
    dryRun,
  })
}

const refreshInput = z.object({
  hipPaths: z.array(z.string().min(1)).min(1),
  /** true = load each project and run the tool, but never save. */
  dryRun: z.boolean(),
})

/**
 * Run the DazToHue shelf's own "Refresh Assets" tool against each project.
 *
 * A `.hip` stores the DazToHue asset definitions it was built with, so
 * switching the installed DazToHue release leaves every existing project on the
 * old ones. "Refresh Assets" is the vendor's answer to that, and until now the
 * only way to reach it was to open each project in Houdini by hand.
 *
 * The studio does not reimplement what the tool does — it EXECUTES the shelf
 * tool's own script, the same strategy `create_houdini_project` uses to build a
 * network, and for the same reason: the script is the ground truth of what the
 * installed release means by a refresh, so this tracks every release without a
 * code change here.
 *
 * Two honest limits, both surfaced in the drawer rather than buried:
 *
 * - **No detection.** Nothing in a scanned project says whether it needs this,
 *   and nothing afterwards says whether it helped — so this is never a check
 *   with a verdict, only an action the user chooses.
 * - **A weaker dry run.** It still loads each project and runs the tool; it
 *   simply never saves. Third-party code is being executed, so "the project
 *   file was not saved" is the guarantee — not "nothing was written".
 */
export async function refreshHoudiniAssets({
  data,
  onProgress,
}: {
  data: unknown
  /** Called with 0-100 as hython works through the projects. */
  onProgress?: (percent: number) => void
}): Promise<MaterialUtilReport> {
  const input = refreshInput.parse(data)
  if (!isTauri()) {
    throw new Error('Refreshing DazToHue assets needs the desktop app (it runs hython).')
  }
  return runMaterialUtil(
    {
      op: 'refresh',
      targets: input.hipPaths.map((hipPath) => ({ hipPath })),
      dryRun: input.dryRun,
    },
    onProgress,
  )
}

const prefillInput = z.object({
  ...chainInput,
  /** The parts to fill. Omitted = both. */
  only: z.array(z.enum(['csv', 'network'])).min(1).optional(),
  projectId: z.string().min(1),
  /** The character whose values are filled in — its export layout is the
   *  source of every path. */
  id: z.string().min(1),
  /** The linked `.hip` files to fill. */
  hipPaths: z.array(z.string().min(1)).min(1),
  dryRun: z.boolean(),
})

/**
 * Fill the blank DazToHue parms of projects that ALREADY exist.
 *
 * Generate project wires a fresh network end-to-end; a project made before that
 * — or before the DazToHue release that adds a parm — can never be regenerated,
 * so the same values are offered as an action here.
 *
 * Two properties worth keeping:
 *
 *  - **Feature-detected per parm.** A parm the installed HDA doesn't have is
 *    reported as missing, never an error, so this ships today and starts
 *    filling the PoseAsset CSV path by itself the day that release lands.
 *  - **Only BLANK parms are written**, so it can never overwrite a value the
 *    user set by hand — the same posture 456.py takes with a blank export
 *    directory.
 *
 * The `$HIP`-relative prefix is computed **per target**, not once: how many
 * `..` hops reach the export root depends on how deep that particular `.hip`
 * sits, and a hand-linked project is routinely a level deeper than a generated
 * one.
 */
export async function prefillHoudiniNetwork({
  data,
}: {
  data: unknown
}): Promise<MaterialUtilReport> {
  const input = prefillInput.parse(data)
  if (!isTauri()) {
    throw new Error('Prefilling a DazToHue network needs the desktop app (it runs hython).')
  }
  const { character, charFolder, scenesRootAbs, relative, finalExportAbs } =
    await prefillContext(input)
  const targets = input.hipPaths.map((hipPath) => {
    const valuesFor = (scenePath?: string) =>
      buildHoudiniPrefill(character, {
        hipRefPrefix: relative
          ? hipRefPrefixFor([hipPath], charFolder, character.exportPath)
          : '',
        scenesRootAbs,
        scenePath,
        // The character's `export/` folder, per target for the same reason the
        // import prefix is: how many `..` hops reach it depends on this `.hip`.
        finalExportDir:
          (relative ? hipRefPrefixFor([hipPath], charFolder, finalExportAbs) : '') || finalExportAbs,
      })
    // No scene picker here — this fills an EXISTING network, and which scene it
    // imports is the network's own business: op_prefill reads the network's set
    // `import_character_dtu_file` and picks that scene's value set from
    // `sceneValues` (keyed by the same absolute `.dth` path 456.py matches on),
    // so a network wired to an outfit scene gets the OUTFIT's CSV offered to a
    // blank parm, never the primary's. The primary `values` remain the fallback
    // for a network with no import wired yet. Only BLANK parms are ever written.
    const sceneValues = Object.fromEntries(
      [character.scenePath, ...character.extraScenes].flatMap((scene) => {
        if (!scene.trim()) return []
        const dth = sceneDthPath(character, scene, scenesRootAbs)
        return dth ? [[dth.toLowerCase(), valuesFor(scene)]] : []
      }),
    )
    return { hipPath, values: valuesFor(undefined), sceneValues }
  })
  return runMaterialUtil({ op: 'prefill', targets, dryRun: input.dryRun, ...chainFields(input) })
}

/**
 * The two folders this character's Houdini networks must read from and write
 * to — what the card and the Utils drawer judge a project's wiring against.
 * Both '' outside the desktop app or for a character that cannot be resolved:
 * unknown roots skip the checks, they never fail them.
 */
export async function fetchHoudiniWiringRoots({
  data,
}: {
  data: unknown
}): Promise<{ exportRoot: string; finalExportDir: string }> {
  const { projectId, id } = characterScopeInput.parse(data)
  if (!isTauri()) return { exportRoot: '', finalExportDir: '' }
  try {
    const { character, finalExportAbs } = await prefillContext({ projectId, id })
    return { exportRoot: character.exportPath, finalExportDir: finalExportAbs }
  } catch {
    return { exportRoot: '', finalExportDir: '' }
  }
}

const rewireInput = z.object({
  ...chainInput,
  projectId: z.string().min(1),
  id: z.string().min(1),
  /** The linked `.hip` files to rewire. */
  hipPaths: z.array(z.string().min(1)).min(1),
  /** The scene whose Daz export a foreign import is pointed at. Omitted = the
   *  primary scene. */
  scenePath: z.string().optional(),
  /** An OLDER export's `.dth` to translate stored shape names from — for a
   *  project whose imports were already repointed by hand, where nothing in
   *  the file names the old export any more. A rewired import needs none: its
   *  own previous `.dth` is the source. */
  namesFrom: z.string().optional(),
  dryRun: z.boolean(),
})

/**
 * Point a project's networks at THIS character — the repair for a project
 * brought in from another one.
 *
 * A copied `.hip` keeps reading the files it was built on: its import nodes
 * name the old project's Daz export (which usually still exists, so nothing
 * calls it broken), its PoseAsset CSV belongs to whatever set that was, and its
 * export directory may point anywhere. `op_rewire` (material_utils.py) rewrites
 * exactly those three, only where they DIFFER from the character, and reports
 * every write with old and new.
 *
 * It also translates the shape NAMES a rewired network stores as text
 * (predelete lists, shape groups): the exporter renamed its shapes between
 * generations, so a network built on an old export names shapes the new one
 * does not contain (`_shape_name_map`, matched through the Daz asset label).
 *
 * Unlike {@link prefillHoudiniNetwork} this overwrites SET parms. That is the
 * point — and why it is a separate action with its own confirmation.
 *
 * One scene per run: every foreign import in the project is pointed at the
 * same chosen scene. A project whose networks belong to different scenes needs
 * the rest set by hand — nothing in a foreign `.dth` path says which of this
 * character's scenes it corresponds to.
 */
export async function rewireHoudiniNetwork({
  data,
}: {
  data: unknown
}): Promise<MaterialUtilReport> {
  const input = rewireInput.parse(data)
  if (!isTauri()) {
    throw new Error('Rewiring a DazToHue network needs the desktop app (it runs hython).')
  }
  const { character, charFolder, scenesRootAbs, relative, finalExportAbs } =
    await prefillContext(input)
  const targets = input.hipPaths.map((hipPath) => ({
    hipPath,
    jobDir: charFolder,
    exportRoot: character.exportPath,
    finalExportDir: finalExportAbs,
    namesFrom: input.namesFrom?.trim() ?? '',
    values: buildHoudiniPrefill(character, {
      hipRefPrefix: relative ? hipRefPrefixFor([hipPath], charFolder, character.exportPath) : '',
      scenesRootAbs,
      scenePath: input.scenePath?.trim() || undefined,
      finalExportDir:
        (relative ? hipRefPrefixFor([hipPath], charFolder, finalExportAbs) : '') || finalExportAbs,
    }),
  }))
  return runMaterialUtil({ op: 'rewire', targets, dryRun: input.dryRun, ...chainFields(input) })
}

/** The character + layout a prefill needs, resolved the same way generation
 *  resolves it (`api/houdini.ts`) so both fill identical values. */
async function prefillContext(input: { projectId: string; id: string }): Promise<{
  character: Character
  charFolder: string
  /** undefined for a sceneless character — `buildHoudiniPrefill` takes that and
   *  returns empty paths, which the Python then leaves alone. */
  scenesRootAbs: string | undefined
  relative: boolean
  /** The character's FINAL export folder (`<char>/<exportSubdir>`), absolute. */
  finalExportAbs: string
}> {
  const project = await resolveProject(input.projectId)
  const lib = charsRoot(project)
  const location = await locateCharacter(lib, input.id)
  if (!location) throw new Error(`Character ${input.id} not found`)
  const character = await storage.getCharacter(lib, input.id, location.definitionAbs)
  if (!character) throw new Error(`Character ${input.id} not found`)
  return {
    character,
    charFolder: location.folderAbs,
    scenesRootAbs: characterScenesRoot(character, location, project.dazSubdir ?? 'daz3d'),
    relative: project.houdiniPathStyle !== 'absolute',
    finalExportAbs: joinPath(location.folderAbs, normalizeRelFolder(project.exportSubdir)),
  }
}

const restoreInput = z.object({
  /** The project to put back — the file the failed run was saving. */
  hipPath: z.string().min(1),
  /** The `…_dthbak` file from that same run's report. The Rust side refuses
   *  anything else, so a stale report can never aim this at another scene. */
  backupPath: z.string().min(1),
})

/**
 * Revert a project to the state it was in before a run that failed.
 *
 * Every real run takes one rolling backup before it saves, and none of that is
 * shown while things work — a "backup written" line on every success is noise
 * that teaches the eye to skip the one line that matters. The backup surfaces
 * exactly once: as this offer, beside the entry that failed.
 *
 * A plain file copy in Rust rather than a Houdini round trip — hython would
 * spend tens of seconds re-saving a scene that is already correct on disk, and
 * that save is one more chance to damage what is being rescued. Restoring does
 * NOT consume the backup: it is rolling, and the next failure needs it too.
 */
export async function restoreHoudiniBackup({ data }: { data: unknown }): Promise<void> {
  const input = restoreInput.parse(data)
  if (!isTauri()) {
    throw new Error('Restoring a Houdini project backup needs the desktop app.')
  }
  await invoke('restore_houdini_backup', { request: input })
}

/**
 * Whether a path is one of the studio's own Houdini backups.
 *
 * The gate on every delete below. `_backup` (material_utils.py) writes exactly
 * `<dir>/backup/<name>_dthbak<ext>` (and `_refresh_backup` its timestamped
 * `…_dthbak_refresh_…` copies), so anything else reaching the discard —
 * from a stale report, a hand-edited value, a future change to the Python —
 * is refused rather than deleted. Houdini's OWN backups live in the same
 * folder and are named `<name>_bak1.hip`; they must never be touched.
 */
export function isStudioBackup(path: string): boolean {
  // The rolling `<name>_dthbak<ext>`, or a Refresh Assets copy
  // `<name>_dthbak_refresh_<YYYYMMDD-HHMMSS-micro><ext>` (`_refresh_backup`).
  return /_dthbak(_refresh_\d{8}-\d{6}-\d{6})?\.[^./\\]+$/i.test(path.trim())
}

const discardInput = z.object({
  /** The `…_dthbak` files to delete — anything else is skipped, not deleted. */
  paths: z.array(z.string().min(1)),
})

/**
 * Delete the backups one drawer session left behind.
 *
 * A backup is an UNDO BUFFER for this sitting, not an archive. Each one is a
 * full copy of the project (~8 MB for a real `.hiplc`), one lands beside every
 * project a run touches, and nothing else in the app would ever collect them —
 * exactly the shape of app-generated data that quietly fills a disk. So the
 * drawer offers to clear them on the way out, and this performs it.
 *
 * Never silent and never unasked: the panel puts this behind a confirm, because
 * the one case where a backup still matters is a failed run the user has not
 * undone yet.
 *
 * A file that cannot be removed (Houdini holding it open) is counted as kept
 * rather than raising — the caller reports how many of how many went, and the
 * next session offers the rest again.
 */
export async function discardHoudiniBackups({ data }: { data: unknown }): Promise<number> {
  const { paths } = discardInput.parse(data)
  if (!isTauri()) {
    throw new Error('Removing Houdini project backups needs the desktop app.')
  }
  const removed = await Promise.all(
    paths.filter(isStudioBackup).map(async (path) => {
      try {
        if (!(await exists(path))) return false
        await remove(path)
        return true
      } catch {
        // locked, or gone between the two calls — offered again next time
        return false
      }
    }),
  )
  return removed.filter(Boolean).length
}

/**
 * Whether two node references point at the SAME material node.
 *
 * Path comparison is case- and separator-insensitive (Windows): the target list
 * comes from a scan (whatever spelling Houdini reported) while the source may
 * have come from a file picker, so `D:\p\x.hiplc` and `d:/p/x.hiplc` are one
 * file. The node path itself is Houdini's own and compared exactly.
 */
export function isSameNode(
  a: { hipPath: string; nodePath: string },
  b: { hipPath: string; nodePath: string },
): boolean {
  const norm = (p: string) => p.trim().replace(/\\/g, '/').toLowerCase()
  return norm(a.hipPath) === norm(b.hipPath) && a.nodePath === b.nodePath
}

/**
 * Copy the source node's texture bakers onto the target nodes.
 *
 * `dryRun` changes nothing on disk and reports exactly what a real run would do
 * — including which materials each target is missing, which is the difference
 * between a copy that bakes and one that only looks copied.
 *
 * A real run saves each touched project ONCE, after taking a single rolling
 * backup into Houdini's own `backup/` folder (`<name>_dthbak.hiplc`).
 */
export async function transferHoudiniMaterials({
  data,
}: {
  data: unknown
}): Promise<MaterialUtilReport> {
  const input = transferInput.parse(data)
  // Checked BEFORE the host check so the refusal is testable (and so a browser
  // build reports the real mistake rather than "needs the desktop app").
  // A target that IS the source would be opened and saved by the same run —
  // append would double the node's own bakers, replace would be a no-op that
  // still rewrites the file.
  if (input.targets.some((t) => isSameNode(t, input.source))) {
    throw new Error('The source node is also a target — deselect it and run again.')
  }
  // A section belonging to the other node kind would be silently dropped by the
  // Python (it filters to the ones it knows), so a run could report success
  // having copied nothing. Refuse at the boundary instead.
  const valid = SECTIONS_BY_KIND[input.nodeType]
  const stray = input.sections.filter((s) => !valid.includes(s))
  if (stray.length > 0) {
    // "a occlusion" / "a groomOcclusion" — `valid` sidesteps the article
    // entirely rather than carrying an a/an table for four words.
    throw new Error(`Not a valid ${input.nodeType} section: ${stray.join(', ')}`)
  }
  if (!isTauri()) {
    throw new Error('Transferring material setups needs the desktop app (it runs hython).')
  }
  // The library root is Settings' Daz library — the SAME value the studio
  // upserts as DAZ3D_LIB, so a rewritten path resolves to what Houdini has.
  // Reading it here (not in the Python) keeps settings access on this side.
  const dazLibRoot = input.useLibVar ? (await storage.getSettings()).dazLibraryFolder.trim() : ''
  if (input.useLibVar && !dazLibRoot) {
    throw new Error(
      'No Daz library folder is set in Settings, so texture paths cannot be pointed at $DAZ3D_LIB — set it, or turn the option off to copy the paths as they are.',
    )
  }
  return runMaterialUtil({ op: 'transfer', ...input, dazLibRoot })
}
