import {
  DTH_FPS,
  formatFps,
  formatDicktator,
  formatFrameRange,
  sameFolder,
  sameFps,
  timelineRangeDiffers,
} from './houdini-defaults.ts'

import type { MaterialScanProject } from './api/native-types.ts'

/**
 * Is this Houdini project actually wired up?
 *
 * Everything here is read off a scan the studio already has (`job`, `fps`,
 * `refs`, `prefill` on {@link MaterialScanProject}) — no extra hython trip. The point is
 * the card badge: a project that will fail when you open it should say so on the
 * character page, not the first time an import comes up empty in Houdini.
 *
 * It is also what makes COPYING a project safe to offer. A copied `.hip` carries
 * the source's `$JOB` and its absolute file references, so it is broken on
 * arrival in exactly the ways checked here — and every one of them has a repair
 * in the Utils drawer.
 *
 * Material TEXTURE paths are checked too, but by their own scoped signal
 * (`refs.missingTextures`) rather than by `refs.broken` — "the file is missing"
 * is not a usable definition of broken in general, since a healthy project
 * reports four of Houdini's own scratch files that simply don't exist until
 * used. The texture set dodges that by being scoped to the DazToHue material
 * node's baker layer parms, measured at zero false positives on a real project.
 *
 * That one is the exception to the repair rule above, and deliberately so: a
 * missing texture is fixed OUTSIDE the studio (reinstall the product, restore
 * the library), so the badge only reports it. It earns the badge anyway because
 * nothing else in the pipeline does — measured on DazToHue 2.5 / Houdini 22.0,
 * baking with a layer texture pointed at a file that does not exist prints
 * `export finished in 0:00:02` and raises nothing at all.
 */

/** One thing wrong with a project. `code` is for tests and styling, `label` is
 *  what the card's tooltip shows. */
export interface HoudiniProjectProblem {
  code:
    | 'unreadable'
    | 'job-unknown'
    | 'job-differs'
    | 'fps-differs'
    | 'timeline-differs'
    | 'dicktator-differs'
    | 'broken-refs'
    | 'foreign-imports'
    | 'csv-mismatch'
    | 'export-dir-differs'
    | 'hip-relative'
    | 'blank-parms'
    | 'missing-textures'
  label: string
}

/** The two folders a project's networks must read from and write to. */
export interface HoudiniWiringRoots {
  /** The character's Daz-export root (`<char>/<houdiniSubdir>/daz-export`). */
  exportRoot?: string
  /** The character's final export folder (`<char>/<exportSubdir>`). */
  finalExportDir?: string
}

export interface HoudiniProjectHealth {
  ok: boolean
  problems: Array<HoudiniProjectProblem>
  /** One line for the card tooltip — every problem, joined. */
  summary: string
}

/** A healthy project, and the answer for one that has not been scanned yet:
 *  absence of data is not a fault, and a badge that appears while the background
 *  scan is still running would cry wolf on every page load. */
export const HEALTHY: HoudiniProjectHealth = { ok: true, problems: [], summary: '' }

export function validateHoudiniProject(
  project: MaterialScanProject | null | undefined,
  /** The character folder — what `$JOB` has to be (v0.64). */
  charFolder: string,
  /** Where this character's Daz exports and Houdini exports live. Optional,
   *  and each check that needs one is SKIPPED without it: an unknown root is
   *  not a reason to call a project wired to the wrong place. */
  roots: HoudiniWiringRoots = {},
): HoudiniProjectHealth {
  if (!project) return HEALTHY
  const problems: Array<HoudiniProjectProblem> = []

  if (!project.ok) {
    problems.push({
      code: 'unreadable',
      label: project.error.trim() || 'The project could not be read.',
    })
    // Nothing below is meaningful for a project that never opened — reporting
    // "$JOB is empty" for a file hython could not read would blame the wrong
    // thing.
    return finish(problems)
  }

  if (project.job.trim() === '') {
    problems.push({ code: 'job-unknown', label: 'The project reports no $JOB.' })
  } else if (!sameFolder(project.job, charFolder)) {
    // Load-bearing, not cosmetic: paths collapse against whatever $JOB the scene
    // carries, so a wrong one makes every picked export store absolutely — and
    // it is what the Utils drawer gates its repath on.
    problems.push({
      code: 'job-differs',
      label: `$JOB points at ${project.job} instead of the character folder.`,
    })
  }

  // The timeline. Only when the scan actually READ one: `0` is an older stored
  // scan or a project that never opened, and badging that would be inventing a
  // fault. DazToHue's own import node sets this when it loads the files (per
  // mrpdean), so a wrong value here is a project where that has not happened
  // yet — including one the studio generated headlessly, where nothing loads a
  // file at all.
  if (project.fps > 0 && !sameFps(project.fps)) {
    problems.push({
      code: 'fps-differs',
      label: `The timeline runs at ${formatFps(project.fps)} fps instead of ${DTH_FPS} — the ROM is one pose per frame at ${DTH_FPS}.`,
    })
  }

  // The playbar RANGE, same family and same rule: the Import node sets it from
  // the Alembic file itself when it loads one (its own routine, per mrpdean),
  // so a difference marks a project where that never ran — a playbar still on
  // Houdini's 1–240 over a ROM that is hundreds of frames long. Judged only
  // when BOTH sides were read (`timelineRangeDiffers` is false on any unknown):
  // an old stored scan has no field, and a project whose Daz export hasn't run
  // has no Alembic to compare against — neither is a fault.
  if (timelineRangeDiffers(project.timeline)) {
    const t = project.timeline
    problems.push({
      code: 'timeline-differs',
      label:
        `The playbar runs ${formatFrameRange(t.start, t.end)} but the Alembic holds frames ` +
        `${formatFrameRange(t.abcStart, t.abcEnd)} — part of the ROM sits outside the timeline.`,
    })
  }

  // Nothing else shows this: the export succeeds and looks right, and only the
  // Dicktator controls in Unreal stay still.
  if (project.dicktator.length > 0) {
    problems.push({
      code: 'dicktator-differs',
      label: `Dicktator 9 needs other node settings (now ${formatDicktator(project.dicktator, 'from')}) — its controls may not work in Unreal.`,
    })
  }

  if (project.refs.broken.length > 0) {
    const n = project.refs.broken.length
    problems.push({
      code: 'broken-refs',
      label: `${n} import path${n === 1 ? ' does' : 's do'} not resolve: ${project.refs.broken.join(', ')}.`,
    })
  }

  // A network importing a `.dth` from OUTSIDE this character's Daz-export
  // root reads another project's export — the state of a project copied in
  // from somewhere else (measured 2026-12-23: both networks of a copied
  // project still read the old project's files, which still existed, so
  // nothing called them broken). Everything downstream then describes the
  // wrong figure while every path resolves.
  const exportRoot = normalizeScanPath(roots.exportRoot ?? '')
  // Absolute or not judged: the scan's paths are, and against a relative root
  // every import on disk would read as foreign.
  if (isAbsolutePath(exportRoot)) {
    const foreign = project.imports
      .map(normalizeScanPath)
      .filter((dth) => dth !== '' && !isInside(dth, exportRoot))
    if (foreign.length > 0) {
      const n = foreign.length
      problems.push({
        code: 'foreign-imports',
        label:
          `${n === 1 ? 'A network imports' : `${n} imports read`} a Daz export outside this character's ` +
          `(${foreign[0]}) — Utils → Rewire to this character points ${n === 1 ? 'it' : 'them'} at its own.`,
      })
    }
  }

  // The PoseAsset CSV must be the sibling `<name>_pose_asset.csv` of the
  // `.dth` its OWN network imports: the export run always delivers the CSV
  // beside the set it belongs to under the set's base name (csvCopyBlock in
  // @dth/rom's dsa.ts), and the delivered CSV bakes per-set reference paths —
  // so a PoseAsset reading another set's CSV gets that set's frame layout the
  // moment the scenes' ROMs diverge (a per-scene override), and that set's
  // baked paths even while they don't. This is what catches an older project
  // still pointed at the primary scene's CSV after its scene grew overrides.
  // A blank csv is the blank-parms story; an unwired network ('' dth) is
  // unjudgeable; an empty list means "not known" (old stored scan, or a
  // DazToHue without the CSV parm) — never "consistent".
  const csvMismatches = project.poseAssets.filter((pair) => {
    const dth = normalizeScanPath(pair.dth)
    const csv = normalizeScanPath(pair.csv)
    if (dth === '' || csv === '' || !dth.endsWith('.dth')) return false
    return csv !== `${dth.slice(0, -'.dth'.length)}_pose_asset.csv`
  })
  if (csvMismatches.length > 0) {
    const first = csvMismatches[0]
    const expected = `${normalizeScanPath(first.dth).slice(0, -'.dth'.length)}_pose_asset.csv`
    const n = csvMismatches.length
    const [got, want] = contrastNames(first.csv, expected)
    problems.push({
      code: 'csv-mismatch',
      label:
        `${n === 1 ? 'A PoseAsset node reads' : `${n} PoseAsset nodes read`} another export set's CSV ` +
        `(${got} instead of ${want}) — wrong frames the moment the scenes' ROMs differ. ` +
        // Each mismatched node has its OWN sibling target, so a plural label
        // must not command one path for all of them.
        (n === 1
          ? `Point it at ${expected}.`
          : `Each belongs beside its own network's .dth — the first at ${expected}.`),
    })
  }

  // Where each network's export set LANDS. The HDA writes
  // `export_directory + character_name`, and everything after Houdini (the
  // Unreal leg, the card's export sets) reads the character's own export
  // folder — a directory anywhere else is a set nobody picks up. Fill network
  // only writes blanks and Make paths portable only rewrites what lands under
  // a known root, so before this check nothing named it.
  const finalExportDir = normalizeScanPath(roots.finalExportDir ?? '')
  if (isAbsolutePath(finalExportDir)) {
    const stray = project.exportDirs
      .map(normalizeScanPath)
      .filter((dir) => dir !== '' && dir !== finalExportDir)
    if (stray.length > 0) {
      const n = stray.length
      problems.push({
        code: 'export-dir-differs',
        label:
          `${n === 1 ? 'An export node writes' : `${n} export nodes write`} to ${stray[0]} instead of this ` +
          `character's export folder — Utils → Rewire to this character repoints ${n === 1 ? 'it' : 'them'}.`,
      })
    }
  }

  if (project.refs.hipRelative.length > 0) {
    // NOT broken — these resolve today. They are flagged because `$HIP` encodes
    // the scene's DEPTH (move the .hip one folder down and every one of them
    // points elsewhere) and because Houdini's own picker writes `$JOB/…`, so a
    // project mixes two spellings of the same folder. Everything the studio
    // generates has been `$JOB`-anchored since runtime v63; Make paths portable
    // re-anchors the rest.
    const n = project.refs.hipRelative.length
    problems.push({
      code: 'hip-relative',
      label:
        `${n} path${n === 1 ? '' : 's'} still anchored on $HIP instead of $JOB — ` +
        `Utils → Make paths portable rewrites ${n === 1 ? 'it' : 'them'}.`,
    })
  }

  if (project.prefill.fillable.length > 0) {
    // Blank, not wrong — the studio knows the value and can fill it. Worth a
    // badge because an unset import/export path is a project that does nothing
    // when you press the button.
    problems.push({
      code: 'blank-parms',
      label: `Not filled in yet: ${project.prefill.fillable.join(', ')}.`,
    })
  }

  if (project.refs.missingTextures.length > 0) {
    // Last. Worth the badge either way — this is the one failure in the list
    // that the rest of the pipeline reports as SUCCESS, so without it the
    // first sign is a wrong-looking character in Unreal. When the missing
    // file's library-relative tail exists under the CURRENT library
    // (`rehomable`), Make paths portable repoints it; otherwise the fix stays
    // outside the studio.
    const n = project.refs.missingTextures.length
    const fixable = countRehomable(project.refs.missingTextures, project.refs.rehomable)
    problems.push({
      code: 'missing-textures',
      label:
        `${n} baker texture${n === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} missing ` +
        `(${nameList(project.refs.missingTextures)}) — DazToHue bakes without ` +
        `${n === 1 ? 'it' : 'them'} and still reports success.` +
        (fixable > 0
          ? ` ${fixable === n ? (n === 1 ? 'It exists' : 'All of them exist') : `${fixable} of them exist`} in your Daz library — Utils → Make paths portable repoints ${fixable === 1 ? 'it' : 'them'}.`
          : ''),
    })
  }

  return finish(problems)
}

/** The problems ONE action repairs — Utils → Rewire to this character. They
 *  share a row in the drawer because they are one condition seen three ways:
 *  the project's networks describe some other character's files. */
const REWIRE_CODES: ReadonlySet<HoudiniProjectProblem['code']> = new Set([
  'foreign-imports',
  'csv-mismatch',
  'export-dir-differs',
])

/** What Rewire to this character would repair on this project — empty when
 *  there is nothing for it to do. The card counts these too, which is what
 *  keeps the drawer from calling a project clean that its card flags
 *  (measured 2026-12-23: "Needs attention" on the card, "every check already
 *  passes" in the drawer, over a csv-mismatch no row owned). */
export function rewireProblems(
  project: MaterialScanProject | null | undefined,
  charFolder: string,
  roots: HoudiniWiringRoots,
): Array<HoudiniProjectProblem> {
  return validateHoudiniProject(project, charFolder, roots).problems.filter((problem) =>
    REWIRE_CODES.has(problem.code),
  )
}

/** The scan's own normalization (material_utils.py `_norm_path` + lowercase),
 *  re-applied defensively: stored entries predate any TS-side guarantees. */
function normalizeScanPath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** A drive path, a UNC share or a POSIX root — already normalized. */
function isAbsolutePath(path: string): boolean {
  return /^[a-z]:\//.test(path) || path.startsWith('/')
}

/** `path` is `root` or below it — both already {@link normalizeScanPath}'d. */
function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

/** How many of `missing` the repath can rehome — the `missingTextures` ∩
 *  `rehomable` intersection, shared by the badge label and the drawer row. */
export function countRehomable(
  missing: ReadonlyArray<string>,
  rehomable: ReadonlyArray<string>,
): number {
  if (rehomable.length === 0 || missing.length === 0) return 0
  const fixable = new Set(rehomable.map(normalizeScanPath))
  return missing.filter((path) => fixable.has(normalizeScanPath(path))).length
}

/** The `missingTextures` the repath CANNOT rehome — the complement of
 *  {@link countRehomable}, full paths. This is the set the DIM owner lookup
 *  names products for (issue #976): everything else has a repair in the app. */
export function unrehomedTextures(
  missing: ReadonlyArray<string>,
  rehomable: ReadonlyArray<string>,
): Array<string> {
  if (missing.length === 0 || rehomable.length === 0) return [...missing]
  const fixable = new Set(rehomable.map(normalizeScanPath))
  return missing.filter((path) => !fixable.has(normalizeScanPath(path)))
}

/** A path's file name with its stored casing kept — `baseName` lowercases for
 *  comparison, which a displayed name must not inherit. */
export function fileBaseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

/** One owner line for the Baker-textures row: a product and the missing files
 *  the DIM manifests claim for it. */
export interface TextureOwnerGroup {
  productName: string
  /** '' when the manifest named none — the line then shows no SKU. */
  sku: string
  /** Basenames of the missing files this product claims, in row order and
   *  de-duplicated: two products' files can share a base name, and printing it
   *  twice on one line reads as a mistake. */
  files: Array<string>
}

/**
 * The unfixable missing textures sorted into owner lines: grouped by the
 * product the DIM manifests claim them for, plus the files no manifest knows —
 * those keep the generic reinstall wording (issue #976). Paired on the PATH the
 * lookup echoed back, not on the base name (which collides across products);
 * pure, so the row and its tests share the one grouping.
 */
export function groupTextureOwners(
  /** Full paths — {@link unrehomedTextures}. */
  unfixable: ReadonlyArray<string>,
  owners: ReadonlyArray<{ path: string; productName: string; sku: string }>,
): { named: Array<TextureOwnerGroup>; unnamed: Array<string> } {
  const byPath = new Map(owners.map((o) => [normalizeScanPath(o.path), o]))
  const groups = new Map<string, TextureOwnerGroup>()
  const unnamed: Array<string> = []
  for (const path of unfixable) {
    const owner = byPath.get(normalizeScanPath(path))
    if (!owner) {
      unnamed.push(path)
      continue
    }
    const key = `${owner.productName}|${owner.sku}`
    const file = fileBaseName(path)
    const group = groups.get(key)
    if (group) {
      if (!group.files.includes(file)) group.files.push(file)
    } else groups.set(key, { productName: owner.productName, sku: owner.sku, files: [file] })
  }
  return { named: [...groups.values()], unnamed }
}

/** Both paths' file names for the "(got instead of want)" contrast — with the
 *  parent folder prepended when the file names alone are identical: two sets
 *  delivering the same base name, or a project moved from an old export root,
 *  would otherwise read "(x_pose_asset.csv instead of x_pose_asset.csv)". */
function contrastNames(actual: string, expected: string): [string, string] {
  const a = baseName(actual)
  const e = baseName(expected)
  if (a !== e) return [a, e]
  return [tailName(actual), tailName(expected)]
}

/** One path's file name — for the tooltip; the full path is in the label once. */
function baseName(path: string): string {
  const norm = normalizeScanPath(path)
  return norm.slice(norm.lastIndexOf('/') + 1)
}

/** The last two segments of a path — `<set folder>/<file>`. */
function tailName(path: string): string {
  const parts = normalizeScanPath(path).split('/')
  return parts.slice(-2).join('/')
}

/** Basenames, capped — this goes in a tooltip, and a project missing a whole
 *  product can be missing dozens of files. Full paths live in the Utils drawer. */
function nameList(paths: ReadonlyArray<string>, cap = 3): string {
  const names = paths.map((p) => p.slice(p.lastIndexOf('/') + 1))
  const shown = names.slice(0, cap).join(', ')
  return names.length > cap ? `${shown} +${names.length - cap} more` : shown
}

function finish(problems: Array<HoudiniProjectProblem>): HoudiniProjectHealth {
  return {
    ok: problems.length === 0,
    problems,
    summary: problems.map((p) => p.label).join(' '),
  }
}
