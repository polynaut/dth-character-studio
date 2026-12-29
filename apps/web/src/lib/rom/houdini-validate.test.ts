import { describe, expect, it } from 'vitest'

import {
  HEALTHY,
  groupTextureOwners,
  rewireProblems,
  unrehomedTextures,
  validateHoudiniProject,
} from './houdini-validate.ts'
import {
  emptyScanStore,
  freshScan,
  hdaLibraryKey,
  renameScanEntry,
  SCAN_ANSWER_VERSION,
  scanCacheKey,
  withScanResults,
} from './houdini-project-cache.ts'

import type { MaterialScanProject } from './api/native-types.ts'

const CHAR = 'D:/proj/Kira'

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
    refs: { collapsible: 0, foreign: 0, broken: [], hipRelative: [], missingTextures: [], rehomable: [] },
    prefill: { fillable: [], missing: [] },
    // The schema's own default — what an entry stored before the field existed
    // parses to: both sides unknown.
    timeline: { start: 0, end: 0, known: false, abcStart: 0, abcEnd: 0, abcKnown: false },
    dicktator: [],
    ...over,
  }
}

describe('validateHoudiniProject', () => {
  it('a wired project reports nothing', () => {
    expect(validateHoudiniProject(scanned(), CHAR)).toEqual(HEALTHY)
  })

  it('an unscanned project is not a fault', () => {
    // The badge must not appear while the background scan is still running —
    // otherwise every character page flashes a warning on load.
    expect(validateHoudiniProject(null, CHAR).ok).toBe(true)
    expect(validateHoudiniProject(undefined, CHAR).ok).toBe(true)
  })

  it('blames only the read failure when the project would not open', () => {
    // A file hython could not read reports no $JOB either — listing that too
    // would blame the wrong thing and bury the actual error.
    const health = validateHoudiniProject(
      scanned({ ok: false, error: 'hython exited 1', job: '', prefill: { fillable: ['x'], missing: [] } }),
      CHAR,
    )
    expect(health.problems.map((p) => p.code)).toEqual(['unreadable'])
    expect(health.summary).toContain('hython exited 1')
  })

  it('flags a Dicktator network whose node values differ', () => {
    const health = validateHoudiniProject(
      scanned({
        dicktator: ['', '1'].map((n) => ({
          label: `/obj/DazToHue/DazToHueExport${n} export_gen_pose_asset_animation`,
          from: 'off',
          to: 'on',
        })),
      }),
      CHAR,
    )
    expect(health.problems.map((p) => p.code)).toEqual(['dicktator-differs'])
    // Two networks, one line.
    expect(health.summary.match(/Export GEN Pose Asset Animation: off/g)).toHaveLength(1)
  })

  it("flags a PoseAsset reading another export set's CSV — the stale-project case", () => {
    // The user's measured case: a project generated for the THICK scene before
    // per-scene overrides existed, its PoseAsset still pointed at the primary
    // set's CSV. Wrong frames the moment the scenes' ROMs diverge, wrong baked
    // reference paths even before.
    const health = validateHoudiniProject(
      scanned({
        poseAssets: [
          {
            dth: 'd:/proj/kira/houdini/daz-export/thick/kira_thick.dth',
            csv: 'd:/proj/kira/houdini/daz-export/primary/kira_pose_asset.csv',
          },
        ],
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.problems.map((p) => p.code)).toEqual(['csv-mismatch'])
    expect(health.summary).toContain('d:/proj/kira/houdini/daz-export/thick/kira_thick_pose_asset.csv')
  })

  describe('a project copied in from another one', () => {
    const ROOTS = { exportRoot: `${CHAR}/houdini/daz-export`, finalExportDir: `${CHAR}/export` }
    // The measured shape: both networks import the OLD project's export, both
    // PoseAssets were filled with this character's CSV, and the second export
    // node writes beside the characters folder.
    const copied = scanned({
      imports: ['d:/old/matt/houdini/mattdefault.dth'],
      poseAssets: [
        { dth: 'd:/old/matt/houdini/mattdefault.dth', csv: 'd:/proj/kira/houdini/daz-export/primary/kira_pose_asset.csv' },
        { dth: 'd:/old/matt/houdini/mattdefault.dth', csv: 'd:/proj/kira/houdini/daz-export/primary/kira_pose_asset.csv' },
      ],
      exportDirs: [`${CHAR}/export`.toLowerCase(), 'd:/proj/_export'],
    })

    it('flags the foreign import and the stray export directory, and Rewire owns all three', () => {
      const health = validateHoudiniProject(copied, CHAR, ROOTS)
      expect(health.problems.map((p) => p.code)).toEqual([
        'foreign-imports',
        'csv-mismatch',
        'export-dir-differs',
      ])
      expect(health.summary).toContain('d:/proj/_export')
      expect(rewireProblems(copied, CHAR, ROOTS).map((p) => p.code)).toEqual([
        'foreign-imports',
        'csv-mismatch',
        'export-dir-differs',
      ])
    })

    it('judges neither without knowing the roots — unknown is never "wrong place"', () => {
      expect(validateHoudiniProject(copied, CHAR).problems.map((p) => p.code)).toEqual(['csv-mismatch'])
    })

    it('does not judge against a relative root — every import would read as foreign', () => {
      expect(
        validateHoudiniProject(copied, CHAR, { exportRoot: 'houdini/daz-export', finalExportDir: 'export' })
          .problems.map((p) => p.code),
      ).toEqual(['csv-mismatch'])
    })

    it("a project reading and writing this character's own folders is healthy — spelling aside", () => {
      const own = scanned({
        imports: ['d:/proj/kira/houdini/daz-export/primary/kira.dth'],
        exportDirs: ['d:/proj/kira/export'],
      })
      expect(
        validateHoudiniProject(own, CHAR, {
          exportRoot: 'D:\\proj\\Kira\\houdini\\daz-export\\',
          finalExportDir: 'D:/proj/Kira/export/',
        }),
      ).toEqual(HEALTHY)
      expect(rewireProblems(own, CHAR, ROOTS)).toEqual([])
    })
  })

  it("a PoseAsset reading its own network's sibling CSV is healthy — spelling differences included", () => {
    expect(
      validateHoudiniProject(
        scanned({
          poseAssets: [
            {
              // Backslashes + case survive an old stored entry; the check
              // re-normalizes rather than trusting the store.
              dth: 'D:\\proj\\Kira\\houdini\\daz-export\\thick\\Kira_Thick.dth',
              csv: 'd:/proj/kira/houdini/daz-export/thick/kira_thick_pose_asset.csv',
            },
          ],
        }),
        CHAR,
      ),
    ).toEqual(HEALTHY)
  })

  it('qualifies the contrast with the set folder when the file names alone are identical', () => {
    // The contract fixture's shape — and the moved-project case: same delivered
    // base name, wrong set folder. Bare basenames would read
    // "(kira_pose_asset.csv instead of kira_pose_asset.csv)".
    const health = validateHoudiniProject(
      scanned({
        poseAssets: [
          {
            dth: 'd:/chars/kira/houdini/daz-export/kirayoga/kira.dth',
            csv: 'd:/chars/kira/houdini/daz-export/kiradefault_g9_gp/kira_pose_asset.csv',
          },
        ],
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.summary).toContain('kiradefault_g9_gp/kira_pose_asset.csv instead of kirayoga/kira_pose_asset.csv')
  })

  it("several mismatched nodes are counted, and each is sent to its OWN network's sibling", () => {
    const health = validateHoudiniProject(
      scanned({
        poseAssets: [
          { dth: 'd:/p/thick/kira_thick.dth', csv: 'd:/p/primary/kira_pose_asset.csv' },
          { dth: 'd:/p/yoga/kira_yoga.dth', csv: 'd:/p/primary/kira_pose_asset.csv' },
        ],
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.summary).toContain('2 PoseAsset nodes read')
    // No single "Point it at" for a plural mismatch — the targets differ.
    expect(health.summary).toContain("Each belongs beside its own network's .dth")
    expect(health.summary).toContain('d:/p/thick/kira_thick_pose_asset.csv')
  })

  it('a blank or unwired PoseAsset pair is not a fault — and neither is an old entry without the field', () => {
    // Blank csv is the blank-parms story; '' dth is an unwired network; [] is
    // "not known" (a pre-v7 stored scan, or a DazToHue without the CSV parm).
    expect(
      validateHoudiniProject(
        scanned({ poseAssets: [{ dth: '', csv: 'd:/x_pose_asset.csv' }, { dth: 'd:/x.dth', csv: '' }] }),
        CHAR,
      ),
    ).toEqual(HEALTHY)
    expect(validateHoudiniProject(scanned({ poseAssets: [] }), CHAR)).toEqual(HEALTHY)
  })

  it('catches a $JOB pointing somewhere else — the copied-project case', () => {
    const health = validateHoudiniProject(scanned({ job: 'D:/proj/Ita' }), CHAR)
    expect(health.ok).toBe(false)
    expect(health.problems.map((p) => p.code)).toEqual(['job-differs'])
    expect(health.summary).toContain('D:/proj/Ita')
  })

  it('accepts a $JOB that differs only by separator or case', () => {
    expect(validateHoudiniProject(scanned({ job: 'd:\\proj\\kira' }), CHAR).ok).toBe(true)
    expect(validateHoudiniProject(scanned({ job: `${CHAR}/` }), CHAR).ok).toBe(true)
  })

  it('catches a timeline that is not the pipeline’s 30 fps', () => {
    // Houdini's own default is 24. A ROM is one pose per FRAME at 30, so every
    // imported frame would land between two of the scene's own.
    const health = validateHoudiniProject(scanned({ fps: 24 }), CHAR)
    expect(health.ok).toBe(false)
    expect(health.problems.map((p) => p.code)).toEqual(['fps-differs'])
    expect(health.summary).toContain('24')
    expect(health.summary).toContain('30')
  })

  it('an FPS the scan has no value for is never a fault', () => {
    // 0 is "nobody read it" — a project that would not open, or an entry stored
    // before the scan reported FPS at all. Badging that would invent a fault,
    // and the repair skips it for the same reason.
    expect(validateHoudiniProject(scanned({ fps: 0 }), CHAR).ok).toBe(true)
    // Float noise is not a difference either — Houdini's FPS is a float that
    // made a JSON round trip.
    expect(validateHoudiniProject(scanned({ fps: 30.0000001 }), CHAR).ok).toBe(true)
    // …but a real broadcast rate IS one: 29.97 is not 30.
    expect(validateHoudiniProject(scanned({ fps: 29.97 }), CHAR).ok).toBe(false)
  })

  it("catches a playbar range that differs from the Alembic file's own", () => {
    // The stale-project case: the Import node sets the playbar from the
    // Alembic when it LOADS one (per mrpdean), so a scene still on Houdini's
    // default 1–240 over a 981-frame ROM is a scene where that never ran —
    // part of the ROM sits outside the timeline.
    const health = validateHoudiniProject(
      scanned({
        timeline: { start: 1, end: 240, known: true, abcStart: 0, abcEnd: 981, abcKnown: true },
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.problems.map((p) => p.code)).toEqual(['timeline-differs'])
    expect(health.summary).toContain('1 – 240')
    expect(health.summary).toContain('0 – 981')
  })

  it('an unknown timeline side is never a fault', () => {
    // Both-unknown is the factory default (an old stored entry). An Alembic
    // that could not be read is a project generated before its Daz export —
    // there is nothing to compare against, and that is not a fault of the
    // scene's range. Float noise on a matching range is not a difference.
    expect(validateHoudiniProject(scanned(), CHAR).ok).toBe(true)
    expect(
      validateHoudiniProject(
        scanned({
          timeline: { start: 1, end: 240, known: true, abcStart: 0, abcEnd: 0, abcKnown: false },
        }),
        CHAR,
      ).ok,
    ).toBe(true)
    expect(
      validateHoudiniProject(
        scanned({
          timeline: {
            start: 0,
            end: 981.0000001,
            known: true,
            abcStart: 0,
            abcEnd: 981,
            abcKnown: true,
          },
        }),
        CHAR,
      ).ok,
    ).toBe(true)
  })

  it('reports unresolved import paths and blank parms, and names them', () => {
    const health = validateHoudiniProject(
      scanned({
        refs: {
          collapsible: 0,
          foreign: 2,
          broken: ['/obj/import import_character_dtu_file'],
          hipRelative: [],
          missingTextures: [],
          rehomable: [],
        },
        prefill: { fillable: ['export_directory'], missing: ['pose_asset_csv_file_path'] },
      }),
      CHAR,
    )
    expect(health.problems.map((p) => p.code)).toEqual(['broken-refs', 'blank-parms'])
    expect(health.summary).toContain('import_character_dtu_file')
    expect(health.summary).toContain('export_directory')
    // `missing` is the DazToHue RELEASE lacking a parm — not this project's
    // fault and not something the user can fix, so it is never a problem.
    expect(health.summary).not.toContain('pose_asset_csv_file_path')
  })

  it('flags a pre-v63 project still anchored on $HIP, and names the fix', () => {
    // These RESOLVE — that is why nothing caught them before. They are a fault
    // because `$HIP` encodes the scene's depth and disagrees with what
    // Houdini's own picker writes into the same node.
    const health = validateHoudiniProject(
      scanned({
        refs: {
          collapsible: 0,
          foreign: 0,
          broken: [],
          hipRelative: ['/obj/dth import_character_dtu_file', '/obj/dth import_character_fbx_file'],
          missingTextures: [],
          rehomable: [],
        },
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.problems.map((p) => p.code)).toEqual(['hip-relative'])
    expect(health.summary).toContain('$JOB')
    // The badge is only useful if it says where the repair lives.
    expect(health.summary).toContain('Make paths portable')
  })

  it('foreign references alone are not a fault', () => {
    // A texture outside the Daz library cannot be made portable; it is reported
    // by the repath flow, but it does not stop the project working.
    expect(
      validateHoudiniProject(
        scanned({
          refs: { collapsible: 3, foreign: 5, broken: [], hipRelative: [], missingTextures: [], rehomable: [] },
        }),
        CHAR,
      ).ok,
    ).toBe(true)
  })

  it('flags baker textures whose file is gone, and says the bake will not', () => {
    // The one problem here with no repair button. It earns the badge because it
    // is the one failure the rest of the pipeline calls SUCCESS: measured on
    // DazToHue 2.5 / Houdini 22.0, baking with a layer texture pointed at a
    // file that does not exist prints `export finished in 0:00:02` and raises
    // nothing — no dialog, no node error.
    const health = validateHoudiniProject(
      scanned({
        refs: {
          collapsible: 0,
          foreign: 0,
          broken: [],
          hipRelative: [],
          missingTextures: ['d:/daz 3d/my daz 3d library/runtime/textures/raiya/rypi5_torso1.jpg'],
          rehomable: [],
        },
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.problems.map((p) => p.code)).toEqual(['missing-textures'])
    // The basename, not the whole path — this lands in a tooltip.
    expect(health.summary).toContain('rypi5_torso1.jpg')
    expect(health.summary).not.toContain('my daz 3d library')
    // Naming the silent-success behaviour is the point of the wording: without
    // it the user reads "missing" as something Houdini would have told them.
    expect(health.summary).toContain('reports success')
  })

  it('points a missing texture at Make paths portable when it exists in the library', () => {
    // The moved-library case: the scan found the file's library-relative tail
    // under $DAZ3D_LIB (`rehomable`), so this one HAS a button — the wording
    // must say so instead of sending the user off to reinstall a product they
    // have. The path spellings differ in case and separators on purpose: both
    // lists come from the scan normalized, but stored entries predate that
    // guarantee, so the intersection re-normalizes.
    const gone = 'E:/Old Daz/Runtime/Textures/Raiya/rypi5_torso1.jpg'
    const health = validateHoudiniProject(
      scanned({
        refs: {
          collapsible: 0,
          foreign: 0,
          broken: [],
          hipRelative: [],
          missingTextures: [gone, 'd:/lib/really_gone.jpg'],
          rehomable: ['e:/old daz/runtime/textures/raiya/rypi5_torso1.jpg'],
        },
      }),
      CHAR,
    )
    expect(health.ok).toBe(false)
    expect(health.summary).toContain('reports success')
    expect(health.summary).toContain('1 of them exist in your Daz library')
    expect(health.summary).toContain('Make paths portable')
  })

  it('keeps the reinstall wording when nothing rehomes', () => {
    const health = validateHoudiniProject(
      scanned({
        refs: {
          collapsible: 0,
          foreign: 0,
          broken: [],
          hipRelative: [],
          missingTextures: ['d:/lib/gone.jpg'],
          rehomable: [],
        },
      }),
      CHAR,
    )
    expect(health.summary).not.toContain('Make paths portable')
  })

  it('caps the texture list so one uninstalled product cannot flood the tooltip', () => {
    const many = Array.from({ length: 12 }, (_, i) => `d:/lib/textures/skin_${i}.jpg`)
    const health = validateHoudiniProject(scanned({ refs: {
      collapsible: 0, foreign: 0, broken: [], hipRelative: [], missingTextures: many, rehomable: [],
    } }), CHAR)
    expect(health.summary).toContain('12 baker textures are missing')
    expect(health.summary).toContain('skin_0.jpg, skin_1.jpg, skin_2.jpg +9 more')
    expect(health.summary).not.toContain('skin_5.jpg')
  })

  it('reports missing textures alongside the repairable problems, never instead', () => {
    // Two different stages fail here — the import round trip and the bake. The
    // badge has to carry both, or fixing the loud one hides the quiet one.
    const health = validateHoudiniProject(
      scanned({
        job: 'D:/proj/Ita',
        refs: {
          collapsible: 0,
          foreign: 0,
          broken: [],
          hipRelative: [],
          missingTextures: ['d:/lib/gone.jpg'],
          rehomable: [],
        },
      }),
      CHAR,
    )
    expect(health.problems.map((p) => p.code)).toEqual(['job-differs', 'missing-textures'])
  })
})

describe('the scan store', () => {
  const HIP = `${CHAR}/houdini/Kira.hiplc`

  it('serves a scan back only while the file is unchanged', () => {
    const key = scanCacheKey(HIP, 1000)
    const store = withScanResults(emptyScanStore(), [{ hipPath: HIP, key, project: scanned() }], 'now')

    expect(freshScan(store, HIP, key)?.job).toBe(CHAR)
    // Saved in Houdini since — a new mtime, so the entry no longer applies.
    expect(freshScan(store, HIP, scanCacheKey(HIP, 2000))).toBeNull()
  })

  it('refuses an entry written before the scan learned a new question', () => {
    // The trap this has now sprung twice: a scan that starts REPORTING or
    // SEEING something new (v2 `imports`, v3 the occlusion node kinds) leaves
    // every stored entry answering the old question while still looking fresh.
    // Measured: a v2 entry lists a project's material and skeleton nodes and
    // omits its occlusion ones, so the drawer said "No DazToHue occlusion
    // nodes in this project" about a project full of them.
    const stale = `${HIP.toLowerCase()}|1000|||2`
    const store = withScanResults(
      emptyScanStore(),
      [{ hipPath: HIP, key: stale, project: scanned() }],
      'now',
    )
    expect(freshScan(store, HIP, scanCacheKey(HIP, 1000))).toBeNull()
  })

  it('an entry written when the scan asked LESS is stale — the question is in the key', () => {
    // Measured: `imports` (which `.dth` each network imports) shipped without
    // a key bump, so every stored entry stayed "fresh" while answering the new
    // question with an empty list — which the dialog correctly reads as "not
    // known", forever, since nothing about the file or its surroundings had
    // changed. A pre-v2 key (no version component) must not match today's.
    const key = scanCacheKey(HIP, 1000)
    const store = withScanResults(emptyScanStore(), [{ hipPath: HIP, key, project: scanned() }], 'now')
    const preVersionKey = `${HIP.toLowerCase()}|1000||`
    expect(key).not.toBe(preVersionKey)
    expect(
      freshScan(
        withScanResults(
          emptyScanStore(),
          [{ hipPath: HIP, key: preVersionKey, project: scanned() }],
          'now',
        ),
        HIP,
        key,
      ),
    ).toBeNull()
    // …while an entry written with today's question still serves.
    expect(freshScan(store, HIP, key)).not.toBeNull()
  })

  it('a MOVED export root invalidates the entry, though the .hip never changed', () => {
    // The export-root move relocated every file the import paths name, and no
    // `.hip` at all. On path+mtime alone the store answered "all resolve" for
    // exactly the projects it had just broken — a scan's verdict is about the
    // file AND its surroundings, so the surroundings are in the key.
    const oldRoot = `${CHAR}/daz3d/dth-exports`
    const key = scanCacheKey(HIP, 1000, oldRoot)
    const store = withScanResults(emptyScanStore(), [{ hipPath: HIP, key, project: scanned() }], 'now')

    expect(freshScan(store, HIP, key)).not.toBeNull()
    expect(freshScan(store, HIP, scanCacheKey(HIP, 1000, `${CHAR}/houdini/daz-export`))).toBeNull()
    // Normalised like every other path lookup — separators and case.
    expect(
      freshScan(store, HIP, scanCacheKey(HIP, 1000, `${CHAR}\\daz3d\\DTH-Exports`)),
    ).not.toBeNull()
  })

  it('a NEWER installed HDA invalidates the entry, though the .hip never changed', () => {
    // The bug this pins, measured 2026-08-10: a scan's `prefill.missing` says
    // "your DazToHue version has no pose_asset_csv_file_path", which was true
    // when it ran and stopped being true the moment a DazToHuePoseAsset.hda
    // carrying that parm landed in `otls/`. Neither the `.hip` nor the export
    // root changed, so the store kept serving the obsolete verdict — and the
    // drawer's Rescan reads through this same cache, so the UI had no way out.
    const before = hdaLibraryKey([{ name: 'DazToHue.hda', mtimeMs: 1000, size: 5604603 }])
    const after = hdaLibraryKey([
      { name: 'DazToHue.hda', mtimeMs: 1000, size: 5604603 },
      { name: 'DazToHuePoseAsset.hda', mtimeMs: 2000, size: 460423 },
    ])
    const key = scanCacheKey(HIP, 1000, '', before)
    const store = withScanResults(emptyScanStore(), [{ hipPath: HIP, key, project: scanned() }], 'now')

    expect(freshScan(store, HIP, key)).not.toBeNull()
    expect(freshScan(store, HIP, scanCacheKey(HIP, 1000, '', after))).toBeNull()
  })

  it('a library REPLACED in place invalidates too — same name, new bytes', () => {
    // The other half of the same install: mrpdean ships a new DazToHue.hda over
    // the old one. Name-only would call that unchanged.
    const before = hdaLibraryKey([{ name: 'DazToHue.hda', mtimeMs: 1000, size: 10 }])
    const key = scanCacheKey(HIP, 1000, '', before)
    const store = withScanResults(emptyScanStore(), [{ hipPath: HIP, key, project: scanned() }], 'now')

    const newMtime = hdaLibraryKey([{ name: 'DazToHue.hda', mtimeMs: 2000, size: 10 }])
    const newSize = hdaLibraryKey([{ name: 'DazToHue.hda', mtimeMs: 1000, size: 11 }])
    expect(freshScan(store, HIP, scanCacheKey(HIP, 1000, '', newMtime))).toBeNull()
    expect(freshScan(store, HIP, scanCacheKey(HIP, 1000, '', newSize))).toBeNull()
  })

  it('the HDA fingerprint ignores directory order and name case, nothing else', () => {
    const a = { name: 'DazToHue.hda', mtimeMs: 1, size: 2 }
    const b = { name: 'DazToHuePoseAsset.hda', mtimeMs: 3, size: 4 }
    expect(hdaLibraryKey([a, b])).toBe(hdaLibraryKey([b, a]))
    expect(hdaLibraryKey([{ ...a, name: 'DAZTOHUE.HDA' }])).toBe(hdaLibraryKey([a]))
    // An unreadable stat is a value, not a wildcard: it must not match a read one.
    expect(hdaLibraryKey([{ name: a.name }])).not.toBe(hdaLibraryKey([a]))
    // No libraries at all (or none readable) is the '' key — which is exactly
    // what the impure half falls back to, so a blind scan stays invalidatable.
    expect(hdaLibraryKey([])).toBe('')
  })

  it('matches a path by separator and case, like every other lookup', () => {
    const key = scanCacheKey(HIP, 1000)
    const store = withScanResults(emptyScanStore(), [{ hipPath: HIP, key, project: scanned() }], 'now')
    expect(freshScan(store, 'D:\\proj\\Kira\\houdini\\KIRA.hiplc', scanCacheKey(HIP, 1000))).not.toBeNull()
  })

  it('never stores an entry for a file it could not stat', () => {
    // No mtime = no key = an entry nothing could ever match OR invalidate.
    const store = withScanResults(
      emptyScanStore(),
      [{ hipPath: HIP, key: scanCacheKey(HIP, undefined), project: scanned() }],
      'now',
    )
    expect(store.projects).toEqual({})
  })

  it('replaces one project and leaves the others', () => {
    const other = `${CHAR}/houdini/Kira_Look.hiplc`
    let store = withScanResults(
      emptyScanStore(),
      [
        { hipPath: HIP, key: scanCacheKey(HIP, 1), project: scanned() },
        { hipPath: other, key: scanCacheKey(other, 1), project: scanned({ hipPath: other }) },
      ],
      'now',
    )
    store = withScanResults(
      store,
      [{ hipPath: HIP, key: scanCacheKey(HIP, 2), project: scanned({ job: 'changed' }) }],
      'later',
    )
    expect(freshScan(store, HIP, scanCacheKey(HIP, 2))?.job).toBe('changed')
    expect(freshScan(store, other, scanCacheKey(other, 1))).not.toBeNull()
  })

  it('prunes projects that left the character, but only when asked', () => {
    const gone = `${CHAR}/houdini/Old.hiplc`
    const store = withScanResults(
      emptyScanStore(),
      [
        { hipPath: HIP, key: scanCacheKey(HIP, 1), project: scanned() },
        { hipPath: gone, key: scanCacheKey(gone, 1), project: scanned({ hipPath: gone }) },
      ],
      'now',
    )
    // The character store prunes: an unlinked project shouldn't be cached forever.
    const pruned = withScanResults(store, [], 'now', [HIP])
    expect(Object.keys(pruned.projects)).toEqual([HIP.toLowerCase()])
    // The SOURCE store doesn't: a template stays cached across the characters
    // it is copied into, which is the whole reason it is a separate store.
    expect(Object.keys(withScanResults(store, [], 'now').projects)).toHaveLength(2)
  })
})


describe('renameScanEntry — a renamed project keeps its scan', () => {
  const FROM = `${CHAR}/houdini/Kira.hiplc`
  const TO = `${CHAR}/houdini/KiraClassic.hiplc`
  const KEY = scanCacheKey(FROM, 1000, `${CHAR}/houdini/daz-export`, 'hda:1:2')
  const store = () =>
    withScanResults(
      emptyScanStore(),
      [{ hipPath: FROM, key: KEY, project: scanned({ hipPath: FROM }) }],
      'now',
    )

  it('follows the file: map key, freshness key and hipPath all move', () => {
    // A rename touches neither the file's mtime nor its contents, so every
    // OTHER part of the verdict is still true — which is what makes re-keying
    // honest here. Without it the entry is orphaned and every reader answers
    // "never scanned", which is how a rename silently un-scanned a project.
    const moved = renameScanEntry(store(), FROM, TO)
    expect(Object.keys(moved.projects)).toEqual([TO.toLowerCase()])
    const entry = moved.projects[TO.toLowerCase()]
    expect(entry.project.hipPath).toBe(TO)
    // …and it reads as FRESH under the new path, which is the whole point.
    expect(
      freshScan(moved, TO, scanCacheKey(TO, 1000, `${CHAR}/houdini/daz-export`, 'hda:1:2')),
    ).not.toBeNull()
    // Only the name changed — the rest of the key is carried verbatim.
    expect(entry.key.split('|').slice(1)).toEqual([
      '1000',
      `${CHAR}/houdini/daz-export`.toLowerCase(),
      'hda:1:2',
      String(SCAN_ANSWER_VERSION),
    ])
  })

  it('leaves a store that never knew the project alone', () => {
    const untouched = renameScanEntry(store(), `${CHAR}/houdini/Someone.hiplc`, TO)
    expect(Object.keys(untouched.projects)).toEqual([FROM.toLowerCase()])
  })
})

describe('texture owner grouping — the DIM manifest lookup (issue #976)', () => {
  const NAILS = 'e:/daz 3d/content/runtime/textures/daz/g9feminine01_nails_d_1005.jpg'
  const FACE = 'e:/daz 3d/content/runtime/textures/daz/g9feminine01_face_d_1001.jpg'
  const TORSO = 'd:/other/runtime/textures/raiya/rypi5_torso1.jpg'
  const essentials = { productName: 'Genesis 9 Starter Essentials', sku: '86268-1' }

  it('unrehomedTextures is the complement of the rehomable intersection', () => {
    // Same normalization as countRehomable: separators and case must not
    // decide whether a file counts as covered.
    expect(
      unrehomedTextures(
        [NAILS, TORSO],
        ['E:\\DAZ 3D\\Content\\Runtime\\Textures\\DAZ\\G9Feminine01_Nails_D_1005.jpg'],
      ),
    ).toEqual([TORSO])
    expect(unrehomedTextures([NAILS], [])).toEqual([NAILS])
    expect(unrehomedTextures([], [NAILS])).toEqual([])
  })

  it('groups the claimed files per product and keeps the unknown ones generic', () => {
    const { named, unnamed } = groupTextureOwners(
      [NAILS, FACE, TORSO],
      [
        { path: NAILS, ...essentials },
        { path: FACE, ...essentials },
      ],
    )
    // ONE line for the product, not one per file — the action is one install.
    expect(named).toEqual([
      {
        ...essentials,
        files: ['g9feminine01_nails_d_1005.jpg', 'g9feminine01_face_d_1001.jpg'],
      },
    ])
    // The file no manifest knows keeps the generic reinstall wording.
    expect(unnamed).toEqual([TORSO])
  })

  it('pairs on the echoed PATH, separator- and case-blind', () => {
    // The lookup echoes back what it was given; nothing downstream re-derives
    // the key, so a `\` or a capital cannot orphan an answer.
    const { named, unnamed } = groupTextureOwners(
      ['D:/lib/Runtime/Textures/Raiya/RyPi5_Torso1.JPG'],
      [{ path: 'd:\\lib\\runtime\\textures\\raiya\\rypi5_torso1.jpg', productName: 'RY Pi 5', sku: '' }],
    )
    expect(named).toEqual([{ productName: 'RY Pi 5', sku: '', files: ['RyPi5_Torso1.JPG'] }])
    expect(unnamed).toEqual([])
  })

  it('two products sharing a base name stay on their own lines', () => {
    // The base name alone is not the key — `torso.jpg` ships in dozens of
    // products, and the line has to name the one the PATH belongs to.
    const MINE = 'd:/lib/runtime/textures/raiya/torso.jpg'
    const THEIRS = 'd:/lib/runtime/textures/other/torso.jpg'
    const { named } = groupTextureOwners(
      [MINE, THEIRS],
      [
        { path: MINE, productName: 'RY Pi 5', sku: '1' },
        { path: THEIRS, productName: 'Other Vendor Skin', sku: '2' },
      ],
    )
    expect(named).toEqual([
      { productName: 'RY Pi 5', sku: '1', files: ['torso.jpg'] },
      { productName: 'Other Vendor Skin', sku: '2', files: ['torso.jpg'] },
    ])
  })

  it('one product claiming two files of the same name prints that name once', () => {
    const A = 'd:/lib/runtime/textures/p/a/bump.jpg'
    const B = 'd:/lib/runtime/textures/p/b/bump.jpg'
    const { named } = groupTextureOwners(
      [A, B],
      [
        { path: A, productName: 'One Product', sku: '3' },
        { path: B, productName: 'One Product', sku: '3' },
      ],
    )
    expect(named).toEqual([{ productName: 'One Product', sku: '3', files: ['bump.jpg'] }])
  })

  it('an empty lookup answer leaves everything generic', () => {
    const { named, unnamed } = groupTextureOwners([NAILS, TORSO], [])
    expect(named).toEqual([])
    expect(unnamed).toEqual([NAILS, TORSO])
  })

  it('two products yield two lines, in first-file order', () => {
    const { named } = groupTextureOwners(
      [NAILS, TORSO],
      [
        { path: TORSO, productName: 'RY Pi 5', sku: '11111' },
        { path: NAILS, ...essentials },
      ],
    )
    expect(named.map((g) => g.productName)).toEqual([
      'Genesis 9 Starter Essentials',
      'RY Pi 5',
    ])
  })
})
