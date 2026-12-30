import { describe, expect, it } from 'vitest'

import {
  buildArtDirectionData,
  buildFbmData,
  cancelFlagPath,
  facPresetSupport,
  generateAll,
  GENERATION_TEMPLATE_CSV,
  poseAssetCsvValidated,
  presetFramesSignature,
  presetPoses,
  referenceFrames,
  resolveRomPaths,
  sceneExportName,
  sceneExportSubfolders,
  sectionPresetAvailable,
  templateBakedPoseNames,
  LEGACY_ROM_ANIMATIONS_FOLDER,
  orphanedRomAnimations,
  ROM_ANIMATIONS_FOLDER,
  toBulkExportOnlyScriptDsa,
  toBuildRomAnimationScriptDsa,
  toBulkRomExportScriptDsa,
  toCharacterScriptDsa,
  toExportScriptDsa,
  toGroomExportScriptDsa,
  toPoseAssetCsv,
  toScanProductsScriptDsa,
} from './generate'
import poseAssetTemplateG9 from './templates/poseasset-g9-dqs-jcmfac-gp-ue5.csv?raw'
import poseAssetTemplateG81 from './templates/poseasset-g8.1-dqs-jcmfac-ue5.csv?raw'
import poseAssetTemplateG9Linear from './templates/poseasset-g9-linear-jcmfac-gp-ue5.csv?raw'
import poseAssetGenDk9 from './templates/poseasset-g9-gen-dk9.csv?raw'

/** Parse the JSON argument of the single `ApplyDTHCharacter(...)` call. The
 *  marker also appears in a comment, so anchor on the last occurrence (the call). */
function characterConfig(content: string) {
  // The config is assigned to a var (so the catch-all error handler can reach
  // it), then passed to ApplyDTHCharacter by name.
  const marker = 'var dthCharacterConfig = '
  const open = content.indexOf(marker) + marker.length
  const close = content.indexOf('\n};', open) + 2
  return JSON.parse(content.slice(open, close))
}
import {
  boneScaleRefPoses,
  flattenRom,
  genRomStartFrame,
  mirrorGroup,
  presetEndFrame,
  presetFrameCount,
  sectionsFromFlatFrames,
} from './frames'
import { applySceneOverride } from './scene-override'
import { characterSchema, defaultSections, flatSectionGroupId, GENERATIONS } from './types'
import { romValidationErrors } from './validation'
import type { GenesisVersion } from './types'

import type { PresetFrames } from './frames'
import type { Character, RomGroup, RomSections } from './types'

/** Known preset-block lengths (the validated DTH G9 assets) — the pure frame
 *  math now takes measured frames explicitly instead of hard-coded constants. */
const FRAMES: PresetFrames = { base: 328, gp: 104, dk: 54, phys: 43 }

function fbmGroup(): RomGroup {
  return {
    id: 'g1',
    label: '',
    suffix: 'centre',
    method: 'individual',
    calculateFrom: 'default',
    poses: [
      {
        id: 'p1',
        name: 'BodyTone',
        morphs: [{ id: 'm1', node: 'Genesis9', prop: 'body_bs_BodyTone', value: 1 }],
        boneScaleRef: false,
      },
      {
        id: 'p2',
        name: 'Glute UpDown',
        morphs: [{ id: 'm2', node: 'Genesis9', prop: 'SS_body_bs_Glute UpDown', value: -1 }],
        boneScaleRef: false,
      },
    ],
  }
}

function makeSections(patch: Partial<RomSections> = {}): RomSections {
  const sections = defaultSections()
  sections.FBM.enabled = true
  sections.FBM.groups = [fbmGroup()]
  return { ...sections, ...patch }
}

function makeCharacter(overrides: Partial<Character> = {}): Character {
  const now = '2026-06-11T00:00:00.000Z'
  return characterSchema.parse({
    id: 'test',
    name: 'Electra G9',
    createdAt: now,
    updatedAt: now,
    sections: makeSections(),
    ...overrides,
  })
}

describe('flattenRom', () => {
  it('numbers frames 0-based across enabled custom sections in canonical order', () => {
    const sections = makeSections()
    sections.EXP.enabled = true
    sections.EXP.groups = [{ ...fbmGroup(), id: 'exp1' }]
    const frames = flattenRom(sections)
    expect(frames.map((f) => [f.frame, f.section, f.name])).toEqual([
      [0, 'EXP', 'BodyTone'],
      [1, 'EXP', 'Glute UpDown'],
      [2, 'FBM', 'BodyTone'],
      [3, 'FBM', 'Glute UpDown'],
    ])
  })

  it('skips disabled and preset sections', () => {
    const sections = makeSections()
    sections.FBM.enabled = false
    expect(flattenRom(sections)).toEqual([])
  })
})

describe('presetFrameCount', () => {
  it('is the absolute frame of the first custom pose (matches the generated CSV)', () => {
    // base only (GEN off) → custom starts at 328
    expect(presetFrameCount(makeSections(), 'female', FRAMES)).toBe(328)

    const gp = makeSections()
    gp.GEN.enabled = true
    expect(presetFrameCount(gp, 'female', FRAMES)).toBe(432)

    const gpPhy = makeSections()
    gpPhy.GEN.enabled = true
    gpPhy.PHY.enabled = true
    gpPhy.PHY.mode = 'preset'
    expect(presetFrameCount(gpPhy, 'female', FRAMES)).toBe(475)
  })
})

describe('sectionsFromFlatFrames', () => {
  it('groups consecutive same-section runs, enables them and falls back to MISC', () => {
    const sections = sectionsFromFlatFrames([
      { section: 'EXP', name: 'Angry', morphs: [] },
      { section: 'EXP', name: 'Happy', morphs: [] },
      { section: 'FBM', name: 'Heavy', morphs: [] },
      { section: 'whatever', name: 'Odd', morphs: [] },
    ])
    expect(sections.EXP.enabled).toBe(true)
    expect(sections.EXP.mode).toBe('custom')
    expect(sections.EXP.groups).toHaveLength(1)
    expect(sections.EXP.groups[0].poses.map((p) => p.name)).toEqual(['Angry', 'Happy'])
    expect(sections.FBM.groups[0].poses.map((p) => p.name)).toEqual(['Heavy'])
    expect(sections.MISC.enabled).toBe(true)
    expect(sections.MISC.groups[0].poses[0].name).toBe('Odd')
  })

  it('coalesces ALTERNATING flat-section runs into ONE stable group per flat section', () => {
    // Flat sections (FBM/MISC) have exactly one group by definition — an
    // interleaved legacy file (FBM, MISC, FBM) used to mint a SECOND FBM group,
    // a shape the editor never produces. The single group must carry the stable
    // flatSectionGroupId so scene-override additions can target imported flat
    // sections exactly like the editor's implicit group.
    const sections = sectionsFromFlatFrames([
      { section: 'FBM', name: 'Heavy', morphs: [] },
      { section: 'MISC', name: 'Odd', morphs: [] },
      { section: 'FBM', name: 'Tall', morphs: [] },
    ])
    expect(sections.FBM.groups).toHaveLength(1)
    expect(sections.FBM.groups[0].id).toBe(flatSectionGroupId('FBM'))
    expect(sections.FBM.groups[0].poses.map((p) => p.name)).toEqual(['Heavy', 'Tall'])
    expect(sections.MISC.groups).toHaveLength(1)
    expect(sections.MISC.groups[0].id).toBe(flatSectionGroupId('MISC'))
    // A scene override addressed at the flat group id reaches the imported poses.
    const merged = applySceneOverride(sections, {
      rom: {
        FBM: {
          replaced: [],
          added: [
            {
              groupId: flatSectionGroupId('FBM'),
              poses: [{ id: 'add1', name: 'BeachFix', morphs: [], boneScaleRef: false }],
            },
          ],
        },
      },
    })
    expect(merged.FBM.groups[0].poses.map((p) => p.name)).toEqual(['Heavy', 'Tall', 'BeachFix'])
  })

  it('grouped sections still split alternating runs into separate groups', () => {
    // EXP/JCM/… keep run semantics: a run boundary IS a group boundary there.
    const sections = sectionsFromFlatFrames([
      { section: 'EXP', name: 'Angry', morphs: [] },
      { section: 'JCM', name: 'Bend', morphs: [] },
      { section: 'EXP', name: 'Happy', morphs: [] },
    ])
    expect(sections.EXP.groups).toHaveLength(2)
    expect(sections.EXP.groups[0].poses.map((p) => p.name)).toEqual(['Angry'])
    expect(sections.EXP.groups[1].poses.map((p) => p.name)).toEqual(['Happy'])
    expect(sections.EXP.groups[0].id).not.toBe(sections.EXP.groups[1].id)
  })
})

describe('mirrorGroup', () => {
  it('clones a left group to right with swapped morph props', () => {
    const left: RomGroup = {
      id: 'gl',
      label: 'MajoraPush',
      suffix: 'left',
      method: 'individual',
    calculateFrom: 'default',
      poses: [
        {
          id: 'pl',
          name: 'MajoraPush1',
          morphs: [{ id: 'ml', node: 'Golden Palace', prop: 'GPL_Majora_Push 1_Left', value: 1 }],
          boneScaleRef: false,
        },
      ],
    }
    const right = mirrorGroup(left)
    expect(right.suffix).toBe('right')
    expect(right.id).not.toBe(left.id)
    expect(right.poses[0].name).toBe('MajoraPush1')
    expect(right.poses[0].morphs[0].prop).toBe('GPL_Majora_Push 1_Right')
  })

  it('leaves non-sided names containing "left" mid-word untouched (CleftChin)', () => {
    const left: RomGroup = {
      id: 'gl',
      label: '',
      suffix: 'left',
      method: 'individual',
      calculateFrom: 'default',
      poses: [
        {
          id: 'pl',
          name: 'Chin',
          // "Cleft" contains "left" but is no side marker — the old blind swap
          // corrupted it into body_bs_CrightChin. Word-initial "left" still swaps.
          morphs: [
            { id: 'mc1', node: 'Genesis9', prop: 'body_bs_CleftChin', value: 1 },
            { id: 'mc2', node: 'Genesis9', prop: 'thigh_left_up', value: 1 },
          ],
          boneScaleRef: false,
        },
      ],
    }
    const right = mirrorGroup(left)
    expect(right.poses[0].morphs[0].prop).toBe('body_bs_CleftChin')
    expect(right.poses[0].morphs[1].prop).toBe('thigh_right_up')
  })

  it('swaps the case twins: uppercase _L suffix and lowercase l_ prefix', () => {
    const left: RomGroup = {
      id: 'gl',
      // G9 bones are lowercase l_-prefixed — the driver-bone label mirrors too.
      label: 'l_thigh',
      suffix: 'left',
      method: 'individual',
      calculateFrom: 'default',
      poses: [
        {
          id: 'pl',
          name: 'ShldrDown',
          morphs: [
            // Stock Daz JCM naming: the uppercase suffix twin of _l.
            { id: 'm1', node: 'Genesis9', prop: 'pJCMShldrDown_40_L', value: 1 },
            // G9 bone naming: the lowercase prefix twin of L_.
            { id: 'm2', node: 'Genesis9', prop: 'l_thigh', value: 1 },
          ],
          boneScaleRef: false,
        },
      ],
    }
    const right = mirrorGroup(left)
    expect(right.label).toBe('r_thigh')
    expect(right.poses[0].morphs[0].prop).toBe('pJCMShldrDown_40_R')
    expect(right.poses[0].morphs[1].prop).toBe('r_thigh')
  })

  it('swaps mid-name prefix markers after _ or digits symmetrically in both cases', () => {
    const left: RomGroup = {
      id: 'gl',
      label: '',
      suffix: 'left',
      method: 'individual',
      calculateFrom: 'default',
      poses: [
        {
          id: 'pl',
          name: 'Bend',
          morphs: [
            // `_` and digits are word chars, so `\b` never fired here — the
            // uppercase prefix rule must use the same letter-only lookbehind
            // as its lowercase twin.
            { id: 'm1', node: 'Genesis9', prop: 'Foot_L_Bend', value: 1 },
            { id: 'm2', node: 'Genesis9', prop: 'Foot_l_Bend', value: 1 },
            { id: 'm3', node: 'Genesis9', prop: 'x3L_twist', value: 1 },
          ],
          boneScaleRef: false,
        },
      ],
    }
    const right = mirrorGroup(left)
    expect(right.poses[0].morphs[0].prop).toBe('Foot_R_Bend')
    expect(right.poses[0].morphs[1].prop).toBe('Foot_r_Bend')
    expect(right.poses[0].morphs[2].prop).toBe('x3R_twist')
  })

  it('leaves non-marker _L / l_ letter runs untouched (Ball_Large, Curl_lower)', () => {
    const left: RomGroup = {
      id: 'gl',
      label: '',
      suffix: 'left',
      method: 'individual',
      calculateFrom: 'default',
      poses: [
        {
          id: 'pl',
          name: 'Guard',
          morphs: [
            // `_L` continuing into a word is no side marker (would become _Rarge).
            { id: 'mg1', node: 'Genesis9', prop: 'Ball_Large', value: 1 },
            // `l_` preceded by a letter is no bone prefix (would become Curr_lower).
            { id: 'mg2', node: 'Genesis9', prop: 'Curl_lower', value: 1 },
          ],
          boneScaleRef: false,
        },
      ],
    }
    const right = mirrorGroup(left)
    expect(right.poses[0].morphs[0].prop).toBe('Ball_Large')
    expect(right.poses[0].morphs[1].prop).toBe('Curl_lower')
  })
})

describe('genRomStartFrame ↔ presetEndFrame coupling', () => {
  it('derives the same offsets as the single frame-math source', () => {
    // The editor's GEN block starts and presetEndFrame must agree by identity:
    // start('dk') is one past the preset end WITHOUT the GEN/PHY terms, and
    // start('gp') follows the DK block when both ROMs are included.
    const both = makeSections()
    both.GEN.enabled = true
    both.GEN.mode = 'preset'
    both.GEN.presetAssets = ['GP9 - Golden Palace.duf', 'DK9 - Dicktator.duf']
    both.PHY.enabled = true
    both.PHY.mode = 'preset'
    const withoutGenPhy = structuredClone(both)
    withoutGenPhy.GEN.enabled = false
    withoutGenPhy.PHY.enabled = false
    const dkStart = genRomStartFrame(both, 'female', 'dk', FRAMES)
    expect(dkStart).toBe(presetEndFrame(withoutGenPhy, 'female', FRAMES) + 1)
    expect(genRomStartFrame(both, 'female', 'gp', FRAMES)).toBe(dkStart + FRAMES.dk)
    // GP only (no DK): GP starts right after the base ROM.
    const gpOnly = structuredClone(both)
    gpOnly.GEN.presetAssets = ['GP9 - Golden Palace.duf']
    expect(genRomStartFrame(gpOnly, 'female', 'gp', FRAMES)).toBe(
      presetEndFrame(withoutGenPhy, 'female', FRAMES) + 1,
    )
  })
})

describe('buildFbmData', () => {
  it('builds the inline extra-frame payload with 0-based frames', () => {
    const data = buildFbmData(makeCharacter())
    expect(data.meta.version).toBe('1.0')
    // The per-block reset flags are gone: runtime v27 always closes block tails.
    expect('resetGPBeforeApplying' in data.meta).toBe(false)
    expect(data.frames[0]).toEqual({
      frame: 0,
      section: 'FBM',
      name: 'BodyTone',
      morphs: [{ node: 'Genesis9', prop: 'body_bs_BodyTone', value: 1 }],
    })
    expect(data.frames[1].frame).toBe(1)
  })

  it('emits exactly node/prop/value per morph — no floor fields (v34)', () => {
    const sections = makeSections()
    sections.FBM.groups[0].poses[0].morphs[0] = {
      id: 'mb',
      node: 'GoldenPalace_G9',
      prop: 'GP9_Anus_Depth',
      value: 0.5,
    }
    const data = buildFbmData(makeCharacter({ sections }))
    // toEqual is exact: the retired base/autoBase floors are gone — the
    // sawtooth floor is always 0 and a dialed walked morph fails loudly in the
    // runtime instead (checkDialedWalkedMorphs).
    expect(data.frames[0].morphs[0]).toEqual({
      node: 'GoldenPalace_G9',
      prop: 'GP9_Anus_Depth',
      value: 0.5,
    })
    expect(data.frames[1].morphs[0]).toEqual({
      node: 'Genesis9',
      prop: 'SS_body_bs_Glute UpDown',
      value: -1,
    })
  })
})

describe('PoseAsset templates', () => {
  const templates = [
    ['G9 CURVE-tail', poseAssetTemplateG9],
    ['G9 linear CURVE-tail', poseAssetTemplateG9Linear],
    ['G8.1 CTL-tail', poseAssetTemplateG81],
  ] as const

  for (const [label, csv] of templates) {
    it(`the ${label} template carries the custom-sections sentinel exactly once`, () => {
      // spliceTemplate throws if it's missing — so a template that loses it can't
      // silently ship a corrupt CSV.
      const count = csv.split(/\r?\n/).filter((l) => l.trim() === 'CUSTOM_SECTIONS_PLACEHOLDER').length
      expect(count).toBe(1)
    })
  }

  it('every generation + skinning that declares a template has a matching template CSV (and vice versa)', () => {
    // GENERATIONS[g].templates (the numbers poseAssetCsvValidated reads) and
    // GENERATION_TEMPLATE_CSV (the raw CSV spliceTemplate splices into) must agree
    // on which combinations are validated. If one gains a row without the other,
    // poseAssetCsvValidated reports "validated" while toPoseAssetCsv silently emits
    // the experimental custom-only layout (or throws) — a truncated PoseAsset with
    // no warning. Keep the two key sets identical.
    const generations = Object.keys(GENERATIONS) as Array<GenesisVersion>
    const withTemplate = generations.flatMap((g) =>
      Object.keys(GENERATIONS[g].templates).map((skinning) => `${g} ${skinning}`),
    )
    const withCsv = generations.flatMap((g) =>
      Object.keys(GENERATION_TEMPLATE_CSV[g] ?? {}).map((skinning) => `${g} ${skinning}`),
    )
    expect(withCsv.toSorted()).toEqual(withTemplate.toSorted())
  })
})

describe('toCharacterScriptDsa', () => {
  it('emits one self-contained script that calls ApplyDTHCharacter with inline data', () => {
    const file = toCharacterScriptDsa(makeCharacter())
    expect(file.fileName).toBe('ROM_ElectraG9_G9.dsa')
    expect(file.target).toBe('daz')
    expect(file.content).toContain('include(dthRuntimeDir + "/.DthWorkflow.dsa");')
    expect(file.content).toContain('ApplyDTHCharacter(')
    const config = characterConfig(file.content)
    expect(config.bIncludeJCM).toBe(true)
    expect(config.bDQS).toBe(true)
    expect(config.extraFrames.frames[0]).toEqual({
      frame: 0,
      section: 'FBM',
      name: 'BodyTone',
      morphs: [{ node: 'Genesis9', prop: 'body_bs_BodyTone', value: 1 }],
    })
    // No separate FBM / CSV / art-direction files — everything is inline.
    expect(file.content).not.toContain('extraJSONs')
    expect(file.content).not.toContain('_FBMs.json')
  })

  it('adds the tear-UV step + flag for a G9 character that opted in', () => {
    const file = toCharacterScriptDsa(makeCharacter({ genesis: 'G9', applyUE5TearUV: true }))
    expect(characterConfig(file.content).bApplyUE5TearUV).toBe(true)
    expect(file.content).toContain('function dthApplyUE5TearUV()')
    expect(file.content).toContain('if (dthCharacterConfig.bApplyUE5TearUV) { dthApplyUE5TearUV(); }')
    expect(file.content).toContain('setValueFromString("UE5")')
  })

  it('keeps the tear-UV flag false when not opted in, and forces it off on non-G9', () => {
    expect(
      characterConfig(toCharacterScriptDsa(makeCharacter({ genesis: 'G9', applyUE5TearUV: false })).content)
        .bApplyUE5TearUV,
    ).toBe(false)
    expect(
      characterConfig(toCharacterScriptDsa(makeCharacter({ genesis: 'G8', applyUE5TearUV: true })).content)
        .bApplyUE5TearUV,
    ).toBe(false)
  })

  it("splits a JCM rule's signed drives[] into positive/negative by angle sign", () => {
    const character = makeCharacter({
      jcmMorphMods: [
        {
          id: 'rule-1',
          boneLabel: 'Left Thigh',
          axis: 'XRotate',
          drives: [
            { id: 'pos', morphName: 'PosDrive', range: { angle: { start: 0, end: 90 }, value: { start: 0, end: 1 } } },
            { id: 'neg', morphName: 'NegDrive', range: { angle: { start: 0, end: -115 }, value: { start: 0, end: 0.33 } } },
          ],
        },
      ],
    })
    const mod = characterConfig(toCharacterScriptDsa(character).content).jcmMorphMods[0]
    // The stored single list splits back into the runtime's positive/negative lists.
    expect(mod.drives).toBeUndefined()
    expect(mod.positive.map((d: { morphName: string }) => d.morphName)).toEqual(['PosDrive'])
    expect(mod.negative.map((d: { morphName: string }) => d.morphName)).toEqual(['NegDrive'])
  })

  it('inlines GP art direction when GEN/GP is enabled', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.GEN.artDirection = [
      {
        id: 'a1',
        rom: 'gp',
        frame: 100,
        name: 'AnusOpen',
        morphs: [{ id: 'am1', node: 'Genesis 9', prop: 'GP_Anus_Open', value: 0.9 }],
      },
    ]
    const config = characterConfig(toCharacterScriptDsa(makeCharacter({ sections })).content)
    expect(config.bIncludeGP).toBe(true)
    expect(config.gpArtDirection.frames[0].morphs[0].prop).toBe('GP_Anus_Open')
    expect(config.dkArtDirection).toBeUndefined()
  })

  it('forward-slashes a custom JCM asset path (DzFile wants /)', () => {
    const sections = makeSections()
    sections.JCM.mode = 'custom'
    sections.JCM.customAssetPath = 'D:\\DAZ 3D\\My Lib\\Custom Base.duf'
    const config = characterConfig(toCharacterScriptDsa(makeCharacter({ sections })).content)
    expect(config.jcmRomPath).toBe('D:/DAZ 3D/My Lib/Custom Base.duf')
  })

  it('passes the resolved ROM paths through to the config', () => {
    const config = characterConfig(
      toCharacterScriptDsa(makeCharacter(), {
        jcm: 'P/G9 DQS JCM FAC - Base.duf',
        gp: 'P/GP9 - Golden Palace.duf',
      }).content,
    )
    expect(config.jcmRomPath).toBe('P/G9 DQS JCM FAC - Base.duf')
    expect(config.gpRomPath).toBe('P/GP9 - Golden Palace.duf')
  })

  it('bakes the run-log path + metadata, and a catch-all that still reports', () => {
    const withFolder = toCharacterScriptDsa(makeCharacter(), {}, undefined, 'D:\\lib\\Electra')
    const config = characterConfig(withFolder.content)
    expect(config.runLogPath).toBe('D:/lib/Electra/dth_rom_run_log.json')
    expect(config.characterName).toBe('Electra G9')
    expect(typeof config.runtimeVersion).toBe('number')
    // Even a catastrophic failure (runtime missing, unexpected exception) writes
    // a minimal log and tells the user to check the studio.
    expect(withFolder.content).toContain('catch (dthErr)')
    expect(withFolder.content).toContain('MessageBox.critical')
    expect(withFolder.content).toContain('dthCharacterConfig.runLogPath')
    // REGRESSION GUARD (v13 broke every script): include() must stay at the TOP
    // level — Daz resolves it via its legacy-include mechanism, which fails
    // inside try/catch ("URIError: Legacy Include"). Top level = unindented line;
    // wrapping it in any block would indent it.
    expect(withFolder.content).toMatch(/^include\(dthRuntimeDir \+ /m)
    // A missing runtime is guarded by a typeof check, not by wrapping include().
    expect(withFolder.content).toContain('typeof ApplyDTHCharacter != "function"')
    // Pure/web context (no character folder): no log path, catch-all still there.
    const noFolder = characterConfig(toCharacterScriptDsa(makeCharacter()).content)
    expect(noFolder.runLogPath).toBeUndefined()
  })

  it('non-G9: genesis in the config, G9-only strength dials zeroed', () => {
    const g81 = characterConfig(
      toCharacterScriptDsa(makeCharacter({ genesis: 'G8.1' })).content,
    )
    expect(g81.genesis).toBe('G8.1')
    // Dialing facs_ctrl_/body_ctrl_ strengths on a non-G9 figure would log a
    // spurious "property not found" run failure — 0 makes the runtime skip them.
    expect(g81.FACsDetailStrength).toBe(0)
    expect(g81.FlexionStrength).toBe(0)
    const g9 = characterConfig(toCharacterScriptDsa(makeCharacter()).content)
    expect(g9.FACsDetailStrength).toBe(1)
    expect(g9.FlexionStrength).toBe(1)
  })
})

// The cold-start include fallback (runtime v84). getScriptFileName() can answer
// with a Daz-internal path on the first row of a Runner batch in a Daz that is
// still starting, so every generated script probes the relative location and
// falls back to the install root baked in HERE, at generation time. The goldens
// pin one already-clean root; these pin the normalization and the wiring, which
// a golden of a single tidy value cannot.
describe('the baked runtime-root fallback', () => {
  const baked = (content: string): string =>
    /var dthBakedRuntimeDir = "([^"]*)";/.exec(content)?.[1] ?? '<absent>'

  it('forward-slashes the Windows root and drops a trailing separator', () => {
    // What the host actually hands over: a `join()`ed Windows path. DzFile/DzDir
    // want '/', and the probe concatenates `+ "/.DthWorkflow.dsa"` rather than
    // joining — a surviving trailing slash would probe a `//` path.
    const content = toCharacterScriptDsa(
      makeCharacter(),
      {},
      FRAMES,
      'D:\\lib\\Electra',
      {},
      {},
      undefined,
      '',
      undefined,
      '',
      'D:\\DAZ 3D\\My DAZ 3D Library\\Scripts\\DTH-Character-Studio\\',
    ).content
    expect(baked(content)).toBe('D:/DAZ 3D/My DAZ 3D Library/Scripts/DTH-Character-Studio')
    expect(content).toContain('(new DzFile(dthBakedRuntimeDir + "/.DthWorkflow.dsa")).exists()')
  })

  it('bakes an EMPTY root in a pure/web context, which switches the fallback off', () => {
    // No host = no install root to promise. The resolver must then behave
    // exactly as it did before v84 rather than probe "" and resolve "/.Dth…".
    const content = toCharacterScriptDsa(makeCharacter()).content
    expect(baked(content)).toBe('')
    expect(content).toContain('if (dthBakedRuntimeDir != "" &&')
  })

  it('reaches EVERY carrier generateAll emits, not just the ROM script', () => {
    // The bug fires on the first row of a Runner BATCH — the bulk carriers are
    // the ones that actually meet it. A root wired only into the ROM script
    // would look fixed in the golden and still fail in the field.
    const products = {
      dimManifestPath: '',
      outputDir: 'C:/out',
      dazLibraryFolder: '',
      characterId: 'test',
      characterName: 'Electra G9',
      genesis: 'G9',
    }
    const character = makeCharacter({
      exportPath: 'X:\\exports',
      sceneOverrides: [
        { scenePath: 'X:\\scenes\\Karen.duf', rom: {}, hair: [{ nodeLabel: 'Cap' }] },
      ],
    })
    const root = 'C:/Lib/Scripts/DTH-Character-Studio'
    const files = generateAll(
      character,
      {},
      FRAMES,
      'D:\\lib\\Electra',
      undefined,
      { dimManifestPath: '', outputDir: 'C:/out', dazLibraryFolder: '' },
      {},
      {},
      'D:\\lib\\Electra',
      '',
      { morphIndexDir: 'C:/idx', products },
      '',
      root,
    )
    const dsa = files.filter((f) => f.fileName.endsWith('.dsa'))
    // Named, not counted: the point is that the BULK carriers (the rows that
    // actually meet the cold start) and the scan scripts are covered, and a
    // count would still pass if one of them silently stopped being emitted.
    expect(dsa.map((f) => f.fileName).sort()).toEqual([
      '.Build_ROM_Animation.dsa',
      '.Bulk_Export_Only.dsa',
      '.Bulk_Hair_Export.dsa',
      '.Bulk_ROM_Export.dsa',
      'Export_ElectraG9_G9.dsa',
      'Export_Hair_ElectraG9_G9.dsa',
      'ROM_ElectraG9_G9.dsa',
      'Scan_Products_ElectraG9.dsa',
    ])
    for (const file of dsa) {
      expect(file.content, file.fileName).toContain(`var dthBakedRuntimeDir = "${root}";`)
    }
  })

  it('emits no runtime block at all in a scan-less Export_ script', () => {
    // Export_/Groom_ include the runtime only for a scan. With none attached
    // there is nothing to resolve — and no stray blank lines where the block
    // would have been (the shape the goldens pin).
    const content = toExportScriptDsa(
      makeCharacter({ exportPath: 'X:/exports' }),
      FRAMES,
      'D:\\lib\\Electra',
    ).content
    expect(content).not.toContain('dthRuntimeDir')
    expect(content).not.toContain('dthBakedRuntimeDir')
    expect(content).not.toMatch(/\n\n\n/)
  })
})

describe('toScanProductsScriptDsa', () => {
  const opts = {
    dimManifestPath: 'E:\\DAZ 3D\\Install Manager\\ManifestFiles',
    outputDir: 'C:\\Users\\me\\AppData\\Local\\app\\product-scans\\proj\\char',
    dazLibraryFolder: 'D:\\DAZ 3D\\My DAZ 3D Library',
  }

  it('emits a Scan_Products_<slug>.dsa that includes the DthProducts runtime and calls DthScanProducts', () => {
    const file = toScanProductsScriptDsa(makeCharacter(), opts)
    expect(file.fileName).toBe('Scan_Products_ElectraG9.dsa')
    expect(file.target).toBe('daz')
    expect(file.content).toContain('// DTH-Runtime: v')
    expect(file.content).toContain('include(dthRuntimeDir + "/.DthProducts.dsa");')
    expect(file.content).toContain('DthScanProducts(')
  })

  it('embeds the character identity and forward-slashed paths', () => {
    const open = file2config(toScanProductsScriptDsa(makeCharacter(), opts).content)
    expect(open.characterId).toBe('test')
    expect(open.characterName).toBe('Electra G9')
    expect(open.genesis).toBe('G9')
    // Backslashes are forward-slashed before embedding (DzFile/DzDir want '/').
    expect(open.dimManifestPath).toBe('E:/DAZ 3D/Install Manager/ManifestFiles')
    expect(open.outputDir).toBe('C:/Users/me/AppData/Local/app/product-scans/proj/char')
    expect(open.dazLibraryFolder).toBe('D:/DAZ 3D/My DAZ 3D Library')
  })
})

/** Parse the JSON argument of the single `DthScanProducts(...)` call. */
function file2config(content: string) {
  const open = content.lastIndexOf('DthScanProducts(') + 'DthScanProducts('.length
  return JSON.parse(content.slice(open, content.lastIndexOf(');')))
}

describe('generateAll', () => {
  it('produces the character script (daz) and the PoseAsset CSV (houdini)', () => {
    const files = generateAll(makeCharacter(), {}, FRAMES)
    expect(files.map((f) => [f.fileName, f.target])).toEqual([
      ['ROM_ElectraG9_G9.dsa', 'daz'],
      ['.Build_ROM_Animation.dsa', 'daz'],
      ['ElectraG9_pose_asset.csv', 'houdini'],
    ])
  })

  it('omits the scan script unless scanProducts options are passed', () => {
    const files = generateAll(makeCharacter(), {}, FRAMES, undefined, undefined, {
      dimManifestPath: 'E:/DIM/ManifestFiles',
      outputDir: 'C:/data/product-scans/proj/char',
      dazLibraryFolder: 'D:/DAZ 3D/My DAZ 3D Library',
    })
    expect(files.map((f) => f.fileName)).toEqual([
      'ROM_ElectraG9_G9.dsa',
      '.Build_ROM_Animation.dsa',
      'Scan_Products_ElectraG9.dsa',
      'ElectraG9_pose_asset.csv',
    ])
    // Without the options the scan script is not emitted.
    expect(generateAll(makeCharacter(), {}, FRAMES).map((f) => f.fileName)).not.toContain(
      'Scan_Products_ElectraG9.dsa',
    )
  })

  it('every generated .dsa opens with the Daz Studio filetype header', () => {
    // The header line is what makes Daz treat the file as a script at all.
    // One character that triggers all four emission sites (character/bulk ROM,
    // standalone Export_, hair export, product scan) — then every .dsa is
    // checked, so a builder added later is covered by construction.
    const files = generateAll(
      makeCharacter({
        exportPath: 'X:\\exports\\e',
        sceneOverrides: [
          {
            scenePath: 'D:/P/Electra/daz3d/Electra.duf',
            rom: {},
            hair: [{ nodeLabel: 'Electra Hair' }],
          },
        ],
      }),
      {},
      FRAMES,
      undefined,
      undefined,
      {
        dimManifestPath: 'E:/DIM/ManifestFiles',
        outputDir: 'C:/data/product-scans/proj/char',
        dazLibraryFolder: 'D:/DAZ 3D/My DAZ 3D Library',
      },
    )
    const scripts = files.filter((f) => f.fileName.endsWith('.dsa'))
    expect(scripts.map((f) => f.fileName)).toEqual(
      expect.arrayContaining([
        'Export_ElectraG9_G9.dsa',
        'Export_Hair_ElectraG9_G9.dsa',
        'Scan_Products_ElectraG9.dsa',
      ]),
    )
    for (const f of scripts) {
      expect(
        f.content.startsWith('// DAZ Studio version 4.22.0.16 filetype DAZ Script\n'),
        `${f.fileName} must open with the filetype header`,
      ).toBe(true)
    }
  })

  // Daz shows a script's Content Library tile by name (`<base>.png`), and the host
  // writes those bytes — but WHICH artwork a script gets follows a rule the core
  // owns: `ROM_<base>.dsa` is one name for two different scripts, one that also
  // runs the export and one that doesn't. So the core tags it.
  describe('script icon tags', () => {
    const icons = (character: Parameters<typeof generateAll>[0]) =>
      generateAll(character, {}, FRAMES)
        .filter((f) => f.target === 'daz')
        .map((f) => [f.fileName, f.icon])

    it('tags a ROM-only script `rom` when no export directory is set', () => {
      // The hidden ROM-animation script rides along untagged (dot-prefixed,
      // no Content Library tile) — like the bulk script below.
      expect(icons(makeCharacter())).toEqual([
        ['ROM_ElectraG9_G9.dsa', 'rom'],
        ['.Build_ROM_Animation.dsa', undefined],
      ])
    })

    it('keeps the ROM tag `rom` and gives the export its own tile', () => {
      // One tile per job: an export dir adds the Export_ script (tagged
      // `export`) and leaves the ROM script's plain `rom` tile alone — there is
      // no combined script left for a `rom-export` tile to mark. The hidden
      // bulk scripts ride along untagged: dot-prefixed, so the Content Library
      // never shows them.
      expect(icons(makeCharacter({ exportPath: 'D:/exports' }))).toEqual([
        ['ROM_ElectraG9_G9.dsa', 'rom'],
        ['Export_ElectraG9_G9.dsa', 'export'],
        ['.Bulk_ROM_Export.dsa', undefined],
        ['.Bulk_Export_Only.dsa', undefined],
        ['.Bulk_Hair_Export.dsa', undefined],
        ['.Build_ROM_Animation.dsa', undefined],
      ])
    })

    it('tags the standalone groom script `export-hair`', () => {
      // The groom script rides on a scene override that lists hair items
      // (groomSceneMap) — the rest of the override defaults in via the schema.
      const character = characterSchema.parse({
        ...makeCharacter({ exportPath: 'D:/exports' }),
        scenePath: 'D:/proj/Electra/daz3d/primary/Electra.duf',
        sceneOverrides: [
          {
            scenePath: 'D:/proj/Electra/daz3d/primary/Electra.duf',
            hair: [{ nodeLabel: 'Ponytail' }],
          },
        ],
      })
      // All three visible scripts, one tile each — the full v38 set.
      expect(icons(character)).toEqual([
        ['ROM_ElectraG9_G9.dsa', 'rom'],
        ['Export_ElectraG9_G9.dsa', 'export'],
        ['.Bulk_ROM_Export.dsa', undefined],
        ['.Bulk_Export_Only.dsa', undefined],
        ['.Bulk_Hair_Export.dsa', undefined],
        ['.Build_ROM_Animation.dsa', undefined],
        ['Export_Hair_ElectraG9_G9.dsa', 'export-hair'],
      ])
    })

    it('tags the product-scan script `scan-products` (runtime v76)', () => {
      const files = generateAll(makeCharacter(), {}, FRAMES, undefined, undefined, {
        dimManifestPath: 'E:/DIM/ManifestFiles',
        outputDir: 'C:/data/product-scans/proj/char',
        dazLibraryFolder: 'D:/DAZ 3D/My DAZ 3D Library',
      })
      const scan = files.find((f) => f.fileName.startsWith('Scan_Products_'))
      expect(scan?.icon).toBe('scan-products')
      // …but NOT the CSV, which isn't a Daz script at all.
      expect(files.find((f) => f.target === 'houdini')?.icon).toBeUndefined()
    })
  })
})

describe('resolveRomPaths', () => {
  const catalog = {
    folder: 'D:/DAZ 3D/My DAZ 3D Library/DazToHue/Poses',
    assets: [
      { name: 'G9 DQS JCM FAC - Base', relPath: 'Genesis 9/DQS/G9 DQS JCM FAC - Base.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'JCM' as const, includesFac: true },
      { name: 'G9 LINEAR JCM FAC - Base', relPath: 'Genesis 9/Linear/G9 LINEAR JCM FAC - Base.duf', genesis: 'G9' as const, skinning: 'linear' as const, section: 'JCM' as const, includesFac: true },
      { name: 'G9 DQS JCM FAC - Mouth', relPath: 'Genesis 9/DQS/G9 DQS JCM FAC - Mouth.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'FAC' as const, includesFac: false },
      { name: 'GP9 - Golden Palace', relPath: 'Genesis 9/Common/Golden Palace 9/GP9 - Golden Palace.duf', genesis: 'G9' as const, skinning: null, section: 'GEN' as const, includesFac: false },
      { name: 'DK9 - Dicktator', relPath: 'Genesis 9/Common/Dicktator 9/DK9 - Dicktator.duf', genesis: 'G9' as const, skinning: null, section: 'GEN' as const, includesFac: false },
    ],
  }

  it('resolves JCM/mouth/GP paths for a default female character with GEN enabled', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    const paths = resolveRomPaths(makeCharacter({ sections }), catalog)
    expect(paths.jcm).toBe(
      'D:/DAZ 3D/My DAZ 3D Library/DazToHue/Poses/Genesis 9/DQS/G9 DQS JCM FAC - Base.duf',
    )
    expect(paths.mouth).toContain('G9 DQS JCM FAC - Mouth.duf')
    expect(paths.gp).toContain('GP9 - Golden Palace.duf')
    expect(paths.dk).toBeUndefined()
  })

  it('honors an explicit linear JCM selection and follows it for the mouth', () => {
    const sections = makeSections()
    sections.JCM.presetAssets = ['G9 LINEAR JCM FAC - Base.duf']
    const paths = resolveRomPaths(makeCharacter({ sections }), catalog)
    expect(paths.jcm).toContain('G9 LINEAR JCM FAC - Base.duf')
    // No linear mouth in this catalog — falls back to the available one.
    expect(paths.mouth).toContain('Mouth.duf')
  })

  it('honors explicit FAC (mouth) and PHY preset selections — same rule as JCM', () => {
    const twoOfEach = {
      folder: 'D:/P',
      assets: [
        { name: 'G9 DQS JCM FAC - Base', relPath: 'base.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'JCM' as const, includesFac: true },
        { name: 'G9 DQS JCM FAC - Mouth', relPath: 'mouth-dqs.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'FAC' as const, includesFac: false },
        { name: 'G9 LINEAR JCM FAC - Mouth', relPath: 'mouth-linear.duf', genesis: 'G9' as const, skinning: 'linear' as const, section: 'FAC' as const, includesFac: false },
        { name: 'G9 Physics A', relPath: 'phys-a.duf', genesis: 'G9' as const, skinning: null, section: 'PHY' as const, includesFac: false },
        { name: 'G9 Physics B', relPath: 'phys-b.duf', genesis: 'G9' as const, skinning: null, section: 'PHY' as const, includesFac: false },
      ],
    }
    // Defaults hold without a pick: skinning-matched mouth, first physics asset.
    const defSections = makeSections()
    defSections.PHY.enabled = true
    const defaults = resolveRomPaths(makeCharacter({ sections: defSections }), twoOfEach)
    expect(defaults.mouth).toContain('mouth-dqs.duf')
    expect(defaults.phys).toContain('phys-a.duf')
    // The editor offers the preset picker for EVERY preset section — a stored
    // pick must resolve, not silently fall back to the default.
    const sections = makeSections()
    sections.PHY.enabled = true
    sections.FAC.presetAssets = ['G9 LINEAR JCM FAC - Mouth.duf']
    sections.PHY.presetAssets = ['G9 Physics B.duf']
    const picked = resolveRomPaths(makeCharacter({ sections }), twoOfEach)
    expect(picked.mouth).toContain('mouth-linear.duf')
    expect(picked.phys).toContain('phys-b.duf')
  })

  it('returns nothing without a catalog and the script config omits the path options', () => {
    expect(resolveRomPaths(makeCharacter(), { folder: '', assets: [] })).toEqual({})
    const config = characterConfig(toCharacterScriptDsa(makeCharacter()).content)
    expect(config.jcmRomPath).toBeUndefined()
    expect(config.mouthRomPath).toBeUndefined()
  })

  it('emits the resolved paths into the character-script config', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    const character = makeCharacter({ sections })
    const config = characterConfig(
      toCharacterScriptDsa(character, resolveRomPaths(character, catalog)).content,
    )
    expect(config.jcmRomPath).toBe(
      'D:/DAZ 3D/My DAZ 3D Library/DazToHue/Poses/Genesis 9/DQS/G9 DQS JCM FAC - Base.duf',
    )
    expect(config.mouthRomPath).toBeDefined()
    expect(config.gpRomPath).toBeDefined()
    expect(config.dkRomPath).toBeUndefined()
  })
})

describe('presetFramesSignature', () => {
  // A catalog with BOTH includesFac variants of the JCM base, so the FAC toggle
  // actually flips which base .duf resolveRomPaths picks (the bug the signature
  // must catch: a resolution change without a signature change = stale frames).
  const catalog = {
    folder: 'D:/Lib/DazToHue/Poses',
    assets: [
      { name: 'G9 DQS JCM FAC - Base', relPath: 'G9 DQS JCM FAC - Base.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'JCM' as const, includesFac: true },
      { name: 'G9 DQS JCM - Base', relPath: 'G9 DQS JCM - Base.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'JCM' as const, includesFac: false },
      { name: 'G9 DQS JCM FAC - Mouth', relPath: 'G9 DQS JCM FAC - Mouth.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'FAC' as const, includesFac: false },
      { name: 'GP9 - Golden Palace', relPath: 'GP9 - Golden Palace.duf', genesis: 'G9' as const, skinning: null, section: 'GEN' as const, includesFac: false },
      { name: 'DK9 - Dicktator', relPath: 'DK9 - Dicktator.duf', genesis: 'G9' as const, skinning: null, section: 'GEN' as const, includesFac: false },
      { name: 'G9 Physics', relPath: 'G9 Physics.duf', genesis: 'G9' as const, skinning: null, section: 'PHY' as const, includesFac: false },
    ],
  }
  /** The paths of the blocks that get MEASURED (mouth is resolved but never measured). */
  const measuredPaths = (c: Character) => {
    const { jcm, gp, dk, phys } = resolveRomPaths(c, catalog)
    return { jcm, gp, dk, phys }
  }

  // Every mutation that changes which blocks are measured / which .duf a block
  // resolves to. Each case asserts BOTH sides: the resolution really changed
  // (the case is meaningful) and the signature changed with it (the editor
  // re-measures). A new resolver input added without extending the signature
  // shows up here as a missing case — add both.
  const resolutionChanges: Array<[string, (c: Character) => void]> = [
    ['FAC toggled off picks the FAC-less JCM base', (c) => { c.sections.FAC.enabled = false }],
    ['FAC switched to custom picks the FAC-less JCM base', (c) => { c.sections.FAC.mode = 'custom' }],
    ['JCM disabled drops the base block', (c) => { c.sections.JCM.enabled = false }],
    ['an explicit JCM preset pick overrides the default', (c) => { c.sections.JCM.presetAssets = ['G9 DQS JCM - Base.duf'] }],
    ['GEN enabled adds the GP block', (c) => { c.sections.GEN.enabled = true }],
    ['PHY enabled adds the Physics block', (c) => { c.sections.PHY.enabled = true }],
    ['genesis change resolves against another generation', (c) => { c.genesis = 'G8.1' }],
  ]

  it.each(resolutionChanges)('changes when %s', (_label, mutate) => {
    const before = makeCharacter()
    const after = makeCharacter()
    mutate(after)
    expect(measuredPaths(after)).not.toEqual(measuredPaths(before))
    expect(presetFramesSignature(after)).not.toBe(presetFramesSignature(before))
  })

  it('changes with gender when GEN is enabled (GP ↔ DK)', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    const female = makeCharacter({ sections })
    const male = makeCharacter({ sections, gender: 'male' })
    expect(measuredPaths(male)).not.toEqual(measuredPaths(female))
    expect(presetFramesSignature(male)).not.toBe(presetFramesSignature(female))
  })

  it('changes with the custom JCM asset path (measured directly, not via the catalog)', () => {
    const before = makeCharacter()
    const after = makeCharacter()
    after.sections.JCM.mode = 'custom'
    after.sections.JCM.customAssetPath = 'X:/my/Custom Base.duf'
    expect(presetFramesSignature(after)).not.toBe(presetFramesSignature(before))
  })

  it('ignores edits that cannot affect the preset blocks (no spurious re-measures)', () => {
    const before = makeCharacter()
    const after = makeCharacter({ name: 'Renamed', facsDetailStrength: 0.5 })
    after.sections.EXP.enabled = true
    after.sections.FBM.groups[0].poses[0].name = 'Edited'
    expect(presetFramesSignature(after)).toBe(presetFramesSignature(before))
  })
})

describe('boneScaleRefPoses — the single reference-FBX rule', () => {
  it('drives referenceFrames one-to-one; a bone-scale flag outside GEN/FBM stays inert', () => {
    const sections = makeSections()
    sections.FBM.groups[0].poses[0].boneScaleRef = true
    // A stray flag on a MISC pose must not produce a reference frame (a file
    // column on a MIS row breaks the HDA's import_from_csv).
    sections.MISC.enabled = true
    sections.MISC.mode = 'custom'
    sections.MISC.groups = [
      {
        id: 'm1',
        label: '',
        suffix: 'centre',
        method: 'individual',
        calculateFrom: 'default',
        poses: [{ id: 'mp', name: 'Odd', morphs: [], boneScaleRef: true }],
      },
    ]
    const walks = boneScaleRefPoses(sections)
    expect(walks.map((w) => [w.section, w.pose.name])).toEqual([['FBM', 'BodyTone']])
    // referenceFrames = the same walks at their absolute frames — by construction.
    const character = makeCharacter({ sections })
    expect(referenceFrames(character, FRAMES)).toEqual(
      walks.map((w) => presetEndFrame(sections, 'female', FRAMES) + 1 + w.relativeFrame),
    )
  })
})

describe('sectionPresetAvailable — availability matches resolveRomPaths resolution', () => {
  // Two catalogs: a full G9 release, and a sparse one (FAC-less linear JCM base
  // only — no GEN, no PHY). For every preset-backed section, "available" must
  // agree with "resolveRomPaths actually yields the block's path": the chip in
  // the editor and the resolution in generation are two views of ONE rule.
  const rich = {
    folder: 'D:/P',
    assets: [
      { name: 'G9 DQS JCM FAC - Base', relPath: 'a.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'JCM' as const, includesFac: true },
      { name: 'G9 DQS JCM FAC - Mouth', relPath: 'b.duf', genesis: 'G9' as const, skinning: 'dqs' as const, section: 'FAC' as const, includesFac: false },
      { name: 'GP9 - Golden Palace', relPath: 'c.duf', genesis: 'G9' as const, skinning: null, section: 'GEN' as const, includesFac: false },
      { name: 'DK9 - Dicktator', relPath: 'd.duf', genesis: 'G9' as const, skinning: null, section: 'GEN' as const, includesFac: false },
      { name: 'G9 Physics', relPath: 'e.duf', genesis: 'G9' as const, skinning: null, section: 'PHY' as const, includesFac: false },
    ],
  }
  const sparse = {
    folder: 'D:/P',
    assets: [
      { name: 'G9 LINEAR JCM - Base', relPath: 'f.duf', genesis: 'G9' as const, skinning: 'linear' as const, section: 'JCM' as const, includesFac: false },
    ],
  }
  // section → the RomPaths key its preset resolves to (GEN female → GP).
  const CASES = [
    ['JCM', 'jcm'],
    ['FAC', 'mouth'],
    ['GEN', 'gp'],
    ['PHY', 'phys'],
  ] as const

  for (const [catalogName, catalog] of [['rich', rich], ['sparse', sparse]] as const) {
    it(`agrees with the resolved paths for the ${catalogName} catalog`, () => {
      for (const [section, pathKey] of CASES) {
        const sections = makeSections()
        sections[section].enabled = true
        sections[section].mode = 'preset'
        const character = makeCharacter({ sections })
        const available = sectionPresetAvailable(
          section,
          catalog,
          'G9',
          'female',
          sections[section].presetAssets,
        )
        const resolved = resolveRomPaths(character, catalog)[pathKey] !== undefined
        expect(available, `${section} availability vs resolution`).toBe(resolved)
      }
    })
  }

  it('reports available on an EMPTY catalog (unknown must not lock the editor)', () => {
    expect(sectionPresetAvailable('GEN', { assets: [] }, 'G9', 'female', [])).toBe(true)
  })
})

describe('facPresetSupport — availability and mouth resolution are ONE rule', () => {
  // The two catalogs where the old pair of signals (availability: a JCM base
  // with includesFac; mouth resolution: any FAC-section asset) DIVERGED.
  const jcmBase = (includesFac: boolean) => ({
    name: includesFac ? 'G9 DQS JCM FAC - Base' : 'G9 DQS JCM - Base',
    relPath: includesFac ? 'fac-base.duf' : 'base.duf',
    genesis: 'G9' as const,
    skinning: 'dqs' as const,
    section: 'JCM' as const,
    includesFac,
  })
  const mouth = {
    name: 'G9 DQS JCM FAC - Mouth',
    relPath: 'mouth.duf',
    genesis: 'G9' as const,
    skinning: 'dqs' as const,
    section: 'FAC' as const,
    includesFac: false,
  }
  /** FAC-section mouth shipped, but every JCM base is FAC-less. */
  const mouthNoFacBase = { folder: 'D:/P', assets: [jcmBase(false), mouth] }
  /** FAC-capable base shipped, but no FAC-section (mouth) asset — the G8.1 shape. */
  const facBaseNoMouth = { folder: 'D:/P', assets: [jcmBase(true)] }

  it('a mouth without any FAC-capable base: unavailable AND no mouth resolves', () => {
    // The mouth companion only adds mouth-node keys over base FAC frames — with
    // no base carrying them, resolving it would hand the runtime a mouth pass
    // over frames that don't exist.
    expect(facPresetSupport(mouthNoFacBase.assets, 'G9').available).toBe(false)
    expect(sectionPresetAvailable('FAC', mouthNoFacBase, 'G9', 'female', [])).toBe(false)
    const paths = resolveRomPaths(makeCharacter(), mouthNoFacBase)
    expect(paths.jcm).toContain('base.duf')
    expect(paths.mouth).toBeUndefined()
  })

  it('a FAC-capable base without a mouth: available, with simply no companion', () => {
    expect(facPresetSupport(facBaseNoMouth.assets, 'G9').available).toBe(true)
    expect(sectionPresetAvailable('FAC', facBaseNoMouth, 'G9', 'female', [])).toBe(true)
    const paths = resolveRomPaths(makeCharacter(), facBaseNoMouth)
    expect(paths.jcm).toContain('fac-base.duf')
    expect(paths.mouth).toBeUndefined()
  })

  it('custom-JCM mouth resolution consumes the same rule (no FAC base → no mouth)', () => {
    const sections = makeSections()
    sections.JCM.mode = 'custom'
    sections.JCM.customAssetPath = 'D:/lib/My Base.duf'
    const character = makeCharacter({ sections })
    expect(resolveRomPaths(character, mouthNoFacBase).mouth).toBeUndefined()
    // With a FAC-capable base in the catalog the companion resolves as before.
    const withBoth = { folder: 'D:/P', assets: [jcmBase(true), mouth] }
    expect(resolveRomPaths(character, withBoth).mouth).toContain('mouth.duf')
  })
})

describe('bIncludeFAC ↔ frame contribution (FAC rides in the JCM base)', () => {
  it('FAC preset with JCM disabled emits bIncludeFAC false (no base = no FAC frames)', () => {
    const sections = makeSections()
    sections.JCM.enabled = false // FAC stays enabled+preset from defaults
    const config = characterConfig(toCharacterScriptDsa(makeCharacter({ sections }), {}, FRAMES).content)
    expect(config.bIncludeJCM).toBe(false)
    expect(config.bIncludeFAC).toBe(false)
  })

  it('a custom JCM base .duf still counts as a base for FAC', () => {
    const sections = makeSections()
    sections.JCM.mode = 'custom'
    sections.JCM.customAssetPath = 'D:/lib/My Base.duf'
    const config = characterConfig(toCharacterScriptDsa(makeCharacter({ sections })).content)
    expect(config.bIncludeFAC).toBe(true)
  })

  it('never emits mouthRomPath when bIncludeFAC is off', () => {
    const sections = makeSections()
    sections.JCM.enabled = true
    sections.JCM.mode = 'custom'
    sections.JCM.customAssetPath = '' // custom without a base .duf → no base ROM
    const config = characterConfig(
      toCharacterScriptDsa(makeCharacter({ sections }), { mouth: 'P/Mouth.duf' }).content,
    )
    expect(config.bIncludeFAC).toBe(false)
    expect(config.mouthRomPath).toBeUndefined()
  })
})

describe('generation method groups in the FBM data', () => {
  it('emits a groups array for additive/cumulative groups with correct frame ranges', () => {
    const sections = makeSections()
    sections.EXP.enabled = true
    sections.EXP.groups = [
      { ...fbmGroup(), id: 'cum', label: 'AnusOpen', method: 'cumulative' },
    ]
    // FBM group stays individual → not in the groups array.
    const data = buildFbmData(makeCharacter({ sections }))
    expect('groups' in data).toBe(true)
    expect((data as { groups?: unknown }).groups).toEqual([
      {
        section: 'EXP',
        name: 'AnusOpen',
        method: 'cumulative',
        startFrame: 0,
        endFrame: 1,
      },
    ])
  })

  it('omits the groups key entirely when all groups are individual/default', () => {
    expect('groups' in buildFbmData(makeCharacter())).toBe(false)
  })
})

describe('buildArtDirectionData', () => {
  it('keeps only the frames that have morphs, sorted by frame, and inlines them into the script', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.GEN.artDirection = [
      {
        id: 'a1',
        rom: 'gp',
        frame: 100,
        name: 'AnusOpen',
        morphs: [{ id: 'am1', node: 'Genesis 9', prop: 'GP_Anus_Open', value: 0.9 }],
      },
      { id: 'a2', rom: 'gp', frame: 96, name: 'VaginaOpen', morphs: [] },
    ]
    const character = makeCharacter({ sections })
    const json = buildArtDirectionData(character, 'gp', 'GP9', 'Golden Palace')
    // Empty frames are skipped — only AnusOpen survives. toEqual is exact: the
    // stored morph id ('am1', schema v19) must NOT reach the emitted payload.
    expect(json?.frames).toHaveLength(1)
    expect(json?.frames[0]).toEqual({
      frame: 100,
      section: 'GP9',
      name: 'AnusOpen',
      morphs: [{ node: 'Genesis 9', prop: 'GP_Anus_Open', value: 0.9 }],
    })
    // The character script inlines the same data as config.gpArtDirection (no DK).
    const config = characterConfig(toCharacterScriptDsa(character).content)
    expect(config.gpArtDirection.frames[0].name).toBe('AnusOpen')
    expect(config.dkArtDirection).toBeUndefined()
  })

  it('returns null without art direction morphs, and the script inlines nothing', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    const character = makeCharacter({ sections })
    expect(buildArtDirectionData(character, 'gp', 'GP9', 'Golden Palace')).toBeNull()
    const config = characterConfig(toCharacterScriptDsa(character).content)
    expect(config.gpArtDirection).toBeUndefined()
    expect(config.dkArtDirection).toBeUndefined()
  })

  it('holds the covered foreskin shape through its closing fence, inside the block', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.GEN.artDirection = [37, 38].map((frame) => ({
      id: `f${frame}`,
      rom: 'dk' as const,
      frame,
      name: `ForeskinCoverStage0${frame - 33}`,
      morphs: [{ id: `m${frame}`, node: 'DicktatorG9', prop: 'DK_Foreskin Preset 01', value: 1 }],
    }))
    const character = makeCharacter({ gender: 'male', sections })
    const holds = (length?: number) =>
      buildArtDirectionData(character, 'dk', 'DK9', 'Dicktator', length)?.frames.map(
        (f) => f.holdThrough,
      )
    expect(holds(54)).toEqual([undefined, 46])
    expect(holds()).toEqual([undefined, 46])
    expect(holds(42)).toEqual([undefined, 41])
  })

  it('drops art-direction frames that key at or beyond the measured block length', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.GEN.artDirection = [
      // In-range (GP block is 104): kept.
      { id: 'ok', rom: 'gp', frame: 100, name: 'AnusOpen', morphs: [{ id: 'aok', node: 'Genesis 9', prop: 'GP_Anus_Open', value: 0.9 }] },
      // >= 104: would stamp at gpStart+5000, deep in the custom-frame range,
      // corrupting a custom pose's deltas. Must be dropped.
      { id: 'oob', rom: 'gp', frame: 5000, name: 'Bogus', morphs: [{ id: 'abo', node: 'Genesis 9', prop: 'GP_Bogus', value: 1 }] },
    ]
    const character = makeCharacter({ sections })
    const json = buildArtDirectionData(character, 'gp', 'GP9', 'Golden Palace', FRAMES.gp)
    expect(json?.frames.map((f) => f.name)).toEqual(['AnusOpen'])
    // Unbounded (no measured length) keeps both — the pure/web path where the
    // runtime fails loud rather than guessing.
    const unbounded = buildArtDirectionData(character, 'gp', 'GP9', 'Golden Palace')
    expect(unbounded?.frames).toHaveLength(2)
  })
})

describe('toPoseAssetCsv', () => {
  it('uses the ground-truth template for the validated config without GEN', () => {
    const file = toPoseAssetCsv(makeCharacter(), FRAMES, '2.0')
    expect(file.experimental).toBeUndefined()
    expect(file.target).toBe('houdini')
    const lines = file.content.trimEnd().split('\n')
    expect(lines[0]).toBe('RET,0,RestPose')
    expect(lines).toContain('JCMGROUP,0,0,ball_l')
    expect(lines).toContain('JCM,3,BallBD40')
    // GEN disabled → the GP block is stripped and custom frames start at 328.
    expect(lines.some((l) => l.startsWith('GEN'))).toBe(false)
    expect(lines).toContain('FBM,328,BodyTone,')
    expect(lines).toContain('FBM,329,GluteUpDown,')
    expect(lines).toContain('CURVE,CTRL_expressions_browDownL')
    expect(lines).not.toContain('CUSTOM_SECTIONS_PLACEHOLDER')
  })

  it('keeps the GP block and starts custom frames at 432 when GEN is enabled', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    const file = toPoseAssetCsv(makeCharacter({ sections }), FRAMES, '2.0')
    const lines = file.content.trimEnd().split('\n')
    expect(file.experimental).toBeUndefined()
    expect(lines).toContain('GEN,328,Fence01')
    expect(lines).toContain('GEN,431,ClitorisErect')
    expect(lines).toContain('FBM,432,BodyTone,')
    expect(lines).toContain('FBM,433,GluteUpDown,')
  })

  it('inserts the fixed PHY block after GP and shifts custom frames when physics is enabled', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.PHY.enabled = true
    sections.PHY.mode = 'preset'
    const file = toPoseAssetCsv(makeCharacter({ sections }), FRAMES, '2.0')
    const lines = file.content.trimEnd().split('\n')
    expect(file.experimental).toBeUndefined()
    // base 0-327, GP 328-431, PHY 432-474, custom (FBM) 475+.
    expect(lines).toContain('GEN,431,ClitorisErect')
    expect(lines).toContain('PHYGROUP,0,0,breast_l,5.0,5.0')
    expect(lines).toContain('PHY,432,BreastOut,-5.0,0.0,0.0')
    expect(lines).toContain('PHY,452,GluteUp,0.0,5.0,0.0')
    expect(lines).toContain('PHY,460,GluteUp,0.0,5.0,0.0')
    expect(lines).toContain('PHY,474,StomachHangForward,0.0,0.0,-5.0')
    expect(lines).toContain('FBM,475,BodyTone,')
    expect(lines).toContain('PHY,440,BreastHangForward,0.0,0.0,-5.0')
    expect(lines).toContain('PHY,449,BreastHangForward,-0.0,0.0,-5.0')
  })

  it('the fixed PHY block mirrors every left/right pair in X and nowhere else', () => {
    // Caught a stray 11.0 in the left BreastHangForward X.
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.PHY.enabled = true
    sections.PHY.mode = 'preset'
    const lines = toPoseAssetCsv(makeCharacter({ sections }), FRAMES, '2.0').content.trimEnd().split('\n')
    const groups: Array<{ bone: string; poses: Array<[string, number, number, number]> }> = []
    for (const line of lines) {
      const cols = line.split(',')
      if (cols[0] === 'PHYGROUP') groups.push({ bone: cols[3], poses: [] })
      else if (cols[0] === 'PHY')
        groups[groups.length - 1].poses.push([cols[2], Number(cols[3]), Number(cols[4]), Number(cols[5])])
    }
    expect(groups.map((g) => g.bone)).toEqual(['breast_l', 'breast_r', 'glute_l', 'glute_r', 'stomach'])
    for (const [left, right] of [['breast_l', 'breast_r'], ['glute_l', 'glute_r']]) {
      const l = groups.find((g) => g.bone === left)!.poses
      const r = groups.find((g) => g.bone === right)!.poses
      expect(r.map(([name]) => name)).toEqual(l.map(([name]) => name))
      for (let i = 0; i < l.length; i++) {
        // X negated, Y and Z carried over. `+ 0` folds the template's `-0.0`
        // into +0: toEqual tells the two zeros apart, the HDA does not.
        const [, rx, ry, rz] = r[i]
        expect([rx + 0, ry, rz], `${left}/${right} ${l[i][0]}`).toEqual([-l[i][1] + 0, l[i][2], l[i][3]])
      }
    }
    // Every push sits on the radius-5 circle (or straight forward), nothing else.
    for (const g of groups) {
      for (const [name, x, y, z] of g.poses) {
        // The diagonals are ±3.5/±3.5 (hypot 4.95), the template's rounding of 5/√2.
        const onCircle = Math.abs(Math.hypot(x, y) - 5) < 0.1 && z === 0
        const forward = x === 0 && y === 0 && z === -5
        expect(onCircle || forward, `${g.bone} ${name} (${x},${y},${z})`).toBe(true)
      }
    }
  })

  it('falls back to custom-only rows with index-based group headers off-template', () => {
    const sections = makeSections()
    sections.JCM.mode = 'custom'
    sections.JCM.groups = [
      {
        id: 'gj',
        label: 'ball_l',
        suffix: 'left',
        method: 'individual',
        calculateFrom: 'default',
        poses: [
          { id: 'p1', name: 'BallBD40', morphs: [], boneScaleRef: false },
          { id: 'p2', name: 'BallBU60', morphs: [], boneScaleRef: false },
        ],
      },
    ]
    const file = toPoseAssetCsv(makeCharacter({ sections }), FRAMES)
    expect(file.experimental).toBe(true)
    // No preset base ROM (JCM custom-groups, empty base path) → the FIRST custom
    // pose lands at frame 0, matching the Daz runtime's startFrame=0. (This used
    // to wrongly start at 1 — the Math.max(...,0) off-by-one, now fixed.)
    expect(file.content.trimEnd().split('\n')).toEqual([
      'JCMGROUP,1,0,ball_l',
      'JCM,0,BallBD40',
      'JCM,1,BallBU60',
      'FBM,2,BodyTone,',
      'FBM,3,GluteUpDown,',
    ])
  })

  it('emits a GROUP header per group — MULTIPLE groups in one section, frames continuous', () => {
    // A section with several groups must emit one header row per group, each
    // BEFORE its first pose, with the pose frames running continuously across
    // the group boundary (the header rows carry no frame).
    const sections = makeSections()
    sections.EXP.enabled = true
    sections.EXP.groups = [
      {
        id: 'e1',
        label: '',
        suffix: 'left',
        method: 'individual',
        calculateFrom: 'default',
        poses: [
          { id: 'e1p1', name: 'BrowUp', morphs: [], boneScaleRef: false },
          { id: 'e1p2', name: 'BrowDown', morphs: [], boneScaleRef: false },
        ],
      },
      {
        id: 'e2',
        label: '',
        suffix: 'right',
        method: 'additive',
        calculateFrom: 'restPose',
        poses: [{ id: 'e2p1', name: 'EyeClosed', morphs: [], boneScaleRef: false }],
      },
    ]
    const file = toPoseAssetCsv(makeCharacter({ sections }), FRAMES, '2.0')
    const lines = file.content.trimEnd().split('\n')
    const start = lines.indexOf('EXPGROUP,0,1,0')
    expect(start).toBeGreaterThan(-1)
    expect(lines.slice(start, start + 5)).toEqual([
      'EXPGROUP,0,1,0', // calc default, method individual, suffix left
      'EXP,328,BrowUp',
      'EXP,329,BrowDown',
      'EXPGROUP,1,2,2', // calc restPose, method additive, suffix right
      'EXP,330,EyeClosed',
    ])
    // The following flat FBM section continues right after — no frame skipped.
    expect(lines).toContain('FBM,331,BodyTone,')
  })

  it('an experimental CSV with no custom rows is EMPTY, never a lone blank line', () => {
    // Measured 2026-12-23 (a G9 male with no custom poses, back when Dicktator
    // fell to this path): the file was the single byte "\n". The PoseAsset node
    // reads `row[0]` of every line, a blank line parses to `[]`, and the project
    // threw IndexError on open. Zero bytes parse to zero rows.
    const sections = makeSections()
    sections.FBM.enabled = false
    sections.FAC.enabled = false // no FAC → no validated template
    const file = toPoseAssetCsv(makeCharacter({ sections }), FRAMES, '2.0')
    expect(file.experimental).toBe(true)
    expect(file.content).toBe('')
  })

  describe('a male character: the Dicktator block in the Golden Palace block’s place', () => {
    const DK_ROWS = poseAssetGenDk9.replace(/\r\n/g, '\n').trimEnd().split('\n')
    // What the CSV carries: the shipped rows, plus PenisScale's reference skeleton
    // and the preset's node-wide "Animation Frame" (2) written onto every group.
    const PENIS_SCALE_REF =
      '{{DTH_EXPORT_DIR}}/Reference Skeletons/{{DTH_EXPORT_NAME}}_frame_381.fbx'
    const CSV_DK_ROWS = DK_ROWS.map((l) =>
      l === 'GEN,381,PenisScale'
        ? `${l},${PENIS_SCALE_REF}`
        : l.replace(/^GENGROUP,0,/, 'GENGROUP,2,'),
    )
    const maleSections = () => {
      const sections = makeSections()
      sections.GEN.enabled = true
      sections.GEN.presetAssets = ['DK9 - Dicktator.duf']
      return sections
    }
    const femaleSections = () => {
      const sections = makeSections()
      sections.GEN.enabled = true
      sections.GEN.presetAssets = ['GP9 - Golden Palace.duf']
      return sections
    }
    const rowsOf = (content: string) => content.trimEnd().split('\n')
    const isGen = (line: string) => line.startsWith('GEN')

    it('the shipped DK block is 54 frames, 328–381 — the measured Dicktator length', () => {
      const frames = DK_ROWS.filter((l) => l.startsWith('GEN,')).map((l) => Number(l.split(',')[1]))
      expect(frames).toEqual(Array.from({ length: 54 }, (_, i) => 328 + i))
      expect(GENERATIONS.G9.templates.dqs?.dkFrames).toBe(54)
    })

    it('is validated ground truth: the DK rows verbatim, every other row a female’s', () => {
      const male = toPoseAssetCsv(
        makeCharacter({ gender: 'male', sections: maleSections() }),
        FRAMES,
        '2.0',
      )
      expect(male.experimental).toBeUndefined()
      const maleRows = rowsOf(male.content)
      expect(maleRows.filter(isGen)).toEqual(CSV_DK_ROWS)
      // DTH's own "…DK9" and "…GP9" presets differ in the GEN rows and nothing
      // else (measured 2026-12-23) — and the custom rows land on the frame after
      // each block, so those are compared apart.
      const female = toPoseAssetCsv(makeCharacter({ sections: femaleSections() }), FRAMES, '2.0')
      const baked = (rows: Array<string>) => rows.filter((l) => !isGen(l) && !l.startsWith('FBM'))
      expect(baked(maleRows)).toEqual(baked(rowsOf(female.content)))
      // The DK block sits right after the base ROM, before anything custom.
      expect(maleRows.indexOf(DK_ROWS[0])).toBeLessThan(
        maleRows.findIndex((l) => l.startsWith('FBM,')),
      )
    })

    it('continues custom frames after base+dk (the dk term pinned)', () => {
      // The dk term of presetEndFrame is where the one historical frame-math
      // crack lived (a base+gp splice that lacked it): base(328)+dk(54)=382.
      const character = makeCharacter({ gender: 'male', sections: maleSections() })
      const first = rowsOf(toPoseAssetCsv(character, FRAMES, '2.0').content).find((l) =>
        l.startsWith('FBM,'),
      )
      expect(first).toBe('FBM,382,BodyTone,')
      // referenceFrames derives from the SAME offset — alignment by construction.
      const refSections = maleSections()
      refSections.FBM.groups[0].poses[0].boneScaleRef = true
      const refChar = makeCharacter({ gender: 'male', sections: refSections })
      expect(referenceFrames(refChar, FRAMES)).toEqual([381, 382])
    })

    it('with no custom poses still carries the whole baked ROM (the empty-node report)', () => {
      const sections = maleSections()
      sections.FBM.enabled = false
      const rows = rowsOf(
        toPoseAssetCsv(makeCharacter({ gender: 'male', sections }), FRAMES, '2.0').content,
      )
      expect(rows.filter((l) => l.startsWith('JCM,')).length).toBeGreaterThan(0)
      expect(rows.filter((l) => l.startsWith('FAC,')).length).toBeGreaterThan(0)
      expect(rows.filter(isGen)).toEqual(CSV_DK_ROWS)
      expect(rows.every((l) => l !== '')).toBe(true)
    })

    it('exports a reference skeleton for PenisScale, which scales bones', () => {
      const character = makeCharacter({
        gender: 'male',
        sections: maleSections(),
        exportPath: 'X:\\exports\\matt',
      })
      expect(CSV_DK_ROWS.filter((l) => l.includes(PENIS_SCALE_REF))).toHaveLength(1)
      expect(referenceFrames(character, FRAMES)).toEqual([381])
      expect(toExportScriptDsa(character, FRAMES).content).toContain('var dthRefFrames = "381";')
      // The frame moves with the base ROM, like the row that names the file.
      const linear = structuredClone(character)
      linear.sections.JCM.presetAssets = ['G9 LINEAR JCM FAC - Base.duf']
      const linearFrames = { ...FRAMES, base: 626 }
      expect(referenceFrames(linear, linearFrames)).toEqual([679])
      expect(toPoseAssetCsv(linear, linearFrames, '2.0').content).toContain(
        'GEN,679,PenisScale,{{DTH_EXPORT_DIR}}/Reference Skeletons/{{DTH_EXPORT_NAME}}_frame_679.fbx',
      )
      // No such row, no such frame: another block length, or no Dicktator.
      expect(referenceFrames(character, { ...FRAMES, dk: 55 })).toEqual([])
      expect(referenceFrames(makeCharacter({ sections: femaleSections() }), FRAMES)).toEqual([])
    })

    it('a DK block that measures differently falls to the experimental path', () => {
      const character = makeCharacter({ gender: 'male', sections: maleSections() })
      const file = toPoseAssetCsv(character, { ...FRAMES, dk: 55 }, '2.0')
      expect(file.experimental).toBe(true)
      expect(rowsOf(file.content).some(isGen)).toBe(false)
      expect(poseAssetCsvValidated(character, '2.0', 328, undefined, undefined, 54)).toBe(true)
      expect(poseAssetCsvValidated(character, '2.0', 328)).toBe(false)
    })

    it('reserves the DK pose names, with the group suffix applied', () => {
      const names = templateBakedPoseNames(
        makeCharacter({ gender: 'male', sections: maleSections() }),
      )
      expect(names).toContain('PenisContraction')
      expect(names).toContain('TesticleMoveOut_l')
      expect(names).toContain('TesticleMoveOut_r')
      expect(names).not.toContain('MajoraPinch01_l')
    })

    it('GP and DK on one figure: DK first, GP moved behind it, flagged experimental', () => {
      const sections = makeSections()
      sections.GEN.enabled = true
      sections.GEN.presetAssets = ['GP9 - Golden Palace.duf', 'DK9 - Dicktator.duf']
      const file = toPoseAssetCsv(makeCharacter({ gender: 'male', sections }), FRAMES, '2.0')
      expect(file.experimental).toBe(true)
      const gen = rowsOf(file.content).filter((l) => l.startsWith('GEN,'))
      const frames = gen.map((l) => Number(l.split(',')[1]))
      // One unbroken run: 54 DK frames, then the 104 GP frames.
      expect(frames).toEqual(Array.from({ length: 54 + 104 }, (_, i) => 328 + i))
      expect(gen[54]).toBe('GEN,382,Fence01')
    })
  })

  describe('G9 with LINEAR skinning', () => {
    const LINEAR: PresetFrames = { ...FRAMES, base: 626 }
    const linearCharacter = (gender: 'male' | 'female', gen: string) => {
      const sections = makeSections()
      sections.JCM.presetAssets = ['G9 LINEAR JCM FAC - Base.duf']
      sections.GEN.enabled = true
      sections.GEN.presetAssets = [gen]
      return makeCharacter({ gender, sections })
    }
    const poses = (content: string) =>
      content
        .split('\n')
        .filter((l) => /^(RET|JCM|FAC|GEN|FBM),/.test(l))
        .map((l) => l.split(','))

    it('male: base ROM, Dicktator block and custom poses run without a gap', () => {
      const file = toPoseAssetCsv(linearCharacter('male', 'DK9 - Dicktator.duf'), LINEAR, '2.0')
      expect(file.experimental).toBeUndefined()
      const rows = poses(file.content)
      expect(rows.map((r) => Number(r[1]))).toEqual(Array.from({ length: 626 + 54 + 2 }, (_, i) => i))
      const nameAt = (frame: number) => rows[frame][2]
      // The frames DTH's own "G9 LINEAR UE5 JCM FAC DK9" preset states.
      expect(nameAt(626)).toBe('Fence01')
      expect(nameAt(677)).toBe('AnusContraction')
      expect(nameAt(679)).toBe('PenisScale')
      expect(nameAt(680)).toBe('BodyTone')
    })

    it('female: the Golden Palace block sits at 626–729', () => {
      const file = toPoseAssetCsv(
        linearCharacter('female', 'GP9 - Golden Palace.duf'),
        LINEAR,
        '2.0',
      )
      expect(file.experimental).toBeUndefined()
      const rows = poses(file.content)
      expect(rows.map((r) => Number(r[1]))).toEqual(
        Array.from({ length: 626 + 104 + 2 }, (_, i) => i),
      )
      expect(rows[729][2]).toBe('ClitorisErect')
    })

    it('a base of another length (617 before DTH 2.0) falls to the experimental path', () => {
      const character = linearCharacter('male', 'DK9 - Dicktator.duf')
      const file = toPoseAssetCsv(character, { ...LINEAR, base: 617 }, '2.0')
      expect(file.experimental).toBe(true)
      expect(file.content).not.toContain('JCM,')
      // Nor may a linear figure pass on the DQS length.
      expect(poseAssetCsvValidated(character, '2.0', 328, undefined, undefined, 54)).toBe(false)
    })

    it('G8.1 has no linear template and stays experimental', () => {
      const sections = makeSections()
      sections.JCM.presetAssets = ['G8.1 LINEAR JCM FAC - Base.duf']
      const file = toPoseAssetCsv(makeCharacter({ genesis: 'G8.1', sections }), FRAMES, '2.0')
      expect(file.experimental).toBe(true)
    })
  })

  it('a base-less character (only FBMs) starts custom frames at 0, not 1', () => {
    // The core-invariant regression guard: FBM-only, no JCM/FAC/GEN/PHY preset.
    const sections = makeSections()
    sections.JCM.enabled = false
    const file = toPoseAssetCsv(makeCharacter({ sections }), FRAMES)
    const first = file.content.trimEnd().split('\n').find((l) => l.startsWith('FBM,'))
    expect(first).toBe('FBM,0,BodyTone,')
    // referenceFrames uses the same offset — a base-less reference pose is at 0 too.
    const refChar = makeCharacter({
      sections: {
        ...sections,
        FBM: {
          ...sections.FBM,
          groups: [
            {
              id: 'g',
              label: '',
              suffix: 'centre',
              method: 'individual',
              calculateFrom: 'default',
              poses: [{ id: 'r', name: 'Ref', morphs: [], boneScaleRef: true }],
            },
          ],
        },
      },
    })
    expect(referenceFrames(refChar, FRAMES)).toEqual([0])
  })

  it('sanitizes control chars out of .dsa comment headers (Daz Script injection)', () => {
    const evil = 'Kira\n DzFile("x").remove(); //'
    const content = toCharacterScriptDsa(makeCharacter({ name: evil }), {}, FRAMES).content
    // The name reaches the // header, but the newline must be stripped so it can't
    // break out of the comment into executable DzScript.
    const header = content.split('\n').find((l) => l.includes('DTH ROM for')) ?? ''
    expect(header).toContain('Kira  DzFile') // newline collapsed to a space
    expect(header).not.toMatch(/\n/)
    // No standalone line in the whole script starts with the injected call.
    expect(content.split('\n').some((l) => l.trim().startsWith('DzFile('))).toBe(false)
  })

  it('escapes U+2028/U+2029 in embedded strings (Daz treats them as line terminators)', () => {
    // Built via fromCharCode — the literal characters are line terminators in
    // THIS source too.
    const sep = String.fromCharCode(0x2028)
    const evil = `Kira${sep}DzFile("x").remove(); //`
    const content = toCharacterScriptDsa(makeCharacter({ name: evil }), {}, FRAMES).content
    // Raw, the separator would END the generated string literal mid-line and the
    // whole script would fail to parse (comments were already hardened; the
    // JSON-embedded strings were not).
    expect(content.includes(sep)).toBe(false)
    expect(content.includes(String.fromCharCode(0x2029))).toBe(false)
    expect(content).toContain('\\u2028') // survives as DATA inside the string
    // Still parseable: the config extractor finds valid JSON.
    expect(characterConfig(content).characterName).toContain('Kira')
  })

  it('the exporter call and the CSV reference paths share one run-time figure name', () => {
    const sections = makeSections()
    sections.JCM.enabled = false
    sections.GEN.enabled = false
    sections.FBM.groups[0].poses[0].boneScaleRef = true
    const character = makeCharacter({ name: 'A,B', sections, exportPath: 'D:/Exports' })
    // CSV side: the reference-FBX path carries the name TOKEN — the real name
    // (scene-suffixed) is only known in Daz at run time.
    const csv = toPoseAssetCsv(character, FRAMES).content
    expect(csv).toContain('Reference Skeletons/{{DTH_EXPORT_NAME}}_frame_')
    // Script side: the comma is normalized to a space in the base name, doExport
    // receives the run-time dthExportName built from it, and the CSV copy
    // substitutes the token with the SAME value — so the exporter writes the
    // file the CSV points at (previously the raw "A,B" made the paths diverge).
    const script = toExportScriptDsa(character, FRAMES).content
    expect(script).toContain('var dthExportName = "A B";')
    expect(script).toContain('doExport(dthExportDir, dthExportName,')
  })

  it('strips Windows-illegal filename chars from the exporter base name', () => {
    const sections = makeSections()
    sections.JCM.enabled = false
    sections.GEN.enabled = false
    sections.FBM.groups[0].poses[0].boneScaleRef = true
    // `"` and `:` are legal in a character name but forbidden in a Windows file
    // name — the exporter's `<name>_frame_N.fbx` write would fail/mangle while the
    // CSV pointed at the clean name.
    const character = makeCharacter({ name: 'Kira "Beach": v2', sections, exportPath: 'D:/Exports' })
    const content = toExportScriptDsa(character, FRAMES).content
    // Each illegal char collapses to a space (original spaces survive beside it).
    const base = content.match(/var dthExportName = "([^"]*)";/)?.[1] ?? ''
    expect(base).toBe('Kira  Beach  v2')
    expect(base).not.toMatch(/["<>:*?|\\]/)
  })

  it('a custom PHY section flags the CSV experimental (physics payload not modeled)', () => {
    // The schema carries no offset/radius/push-XYZ for custom PHY rows yet, so a
    // custom PHY block must not ship as validated ground truth.
    expect(toPoseAssetCsv(makeCharacter(), FRAMES, '2.0').experimental).toBeUndefined()
    const sections = makeSections()
    sections.PHY.enabled = true
    sections.PHY.mode = 'custom'
    sections.PHY.groups = [{ ...fbmGroup(), id: 'phy1' }]
    expect(toPoseAssetCsv(makeCharacter({ sections }), FRAMES, '2.0').experimental).toBe(true)
  })

  it('sanitizes commas/newlines out of CSV group labels', () => {
    const sections = makeSections()
    sections.JCM.mode = 'custom'
    sections.JCM.groups = [
      {
        id: 'g',
        label: 'evil,label\ninjected',
        suffix: 'left',
        method: 'individual',
        calculateFrom: 'default',
        poses: [{ id: 'p', name: 'Pose', morphs: [], boneScaleRef: false }],
      },
    ]
    const rows = toPoseAssetCsv(makeCharacter({ sections }), FRAMES).content.split('\n')
    const group = rows.find((r) => r.startsWith('JCMGROUP')) ?? ''
    expect(group).toBe('JCMGROUP,1,0,evil label injected') // comma + newline → space
    expect(rows.every((r) => !r.includes('\n'))).toBe(true)
  })

  it('a bone-scale frame emits the reference-FBX token path in the CSV file column', () => {
    const sections = makeSections()
    sections.JCM.enabled = false
    sections.GEN.enabled = false
    sections.FBM.groups[0].poses[0].boneScaleRef = true
    const character = makeCharacter({ name: 'Karen', sections })
    const fbmRows = toPoseAssetCsv(character, FRAMES)
      .content.split('\n')
      .filter((r) => r.startsWith('FBM,'))
    const ref = fbmRows.find((r) => r.includes('{{DTH_EXPORT_DIR}}')) ?? ''
    const frame = ref.split(',')[1]
    // Both tokens: dir AND name resolve in Daz at run time (the name is
    // scene-suffixed there), matching what the DTH Exporter writes under a
    // Reference Skeletons subdir.
    expect(ref).toContain(`{{DTH_EXPORT_DIR}}/Reference Skeletons/{{DTH_EXPORT_NAME}}_frame_${frame}.fbx`)
    // Non-bone-scale FBM rows keep an empty file column.
    expect(fbmRows.filter((r) => r.endsWith(',')).length).toBeGreaterThan(0)
  })

  it('a bone-scale flag on a MISC pose stays inert — MIS rows never carry a file', () => {
    // A non-empty file on a MIS row makes the HDA's import_from_csv fail (the
    // parser reads the column but the node has no Misc reference-FBX parameter,
    // measured on 2.4.3) — so only GEN/FBM may emit reference paths/frames.
    const sections = makeSections()
    sections.JCM.enabled = false
    sections.GEN.enabled = false
    sections.FBM.groups[0].poses[0].boneScaleRef = true
    sections.MISC.enabled = true
    sections.MISC.groups = [
      {
        ...fbmGroup(),
        id: 'm1',
        poses: [{ id: 'm', name: 'TorsoLength', morphs: [], boneScaleRef: true }],
      },
    ]
    const character = makeCharacter({ name: 'Karen', sections })
    const rows = toPoseAssetCsv(character, FRAMES).content.split('\n')
    const misRows = rows.filter((r) => r.startsWith('MIS,'))
    expect(misRows.length).toBeGreaterThan(0)
    expect(misRows.every((r) => r.endsWith(','))).toBe(true) // empty file column
    // The exporter gets only the FBM reference frame — the flagged MISC pose is excluded.
    const fbmRef = rows.find((r) => r.startsWith('FBM,') && r.includes('{{DTH_EXPORT_DIR}}')) ?? ''
    expect(referenceFrames(character, FRAMES)).toEqual([Number(fbmRef.split(',')[1])])
  })
})

// Finding 2: the G9 gate pins the baked block lengths (base 328, GP 104, phys 43)
// the same way the G8.1 gate pins 188 — a base/GP/phys that measures differently
// (a future or custom asset) can't silently splice custom rows at the wrong
// offset; it falls to the experimental custom-only path instead.
describe('toPoseAssetCsv — G9 baked-length guard', () => {
  it('stays experimental on an unexpected base length', () => {
    expect(toPoseAssetCsv(makeCharacter(), { ...FRAMES, base: 330 }, '2.0').experimental).toBe(true)
  })

  it('stays experimental when GP is included but the GP block measures ≠ 104', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    const file = toPoseAssetCsv(makeCharacter({ sections }), { ...FRAMES, gp: 96 }, '2.0')
    expect(file.experimental).toBe(true)
  })

  it('ignores GP length when GP is not included (the baked GP rows are stripped)', () => {
    // GEN off → the wrong gp measurement is irrelevant, still validated.
    expect(toPoseAssetCsv(makeCharacter(), { ...FRAMES, gp: 96 }, '2.0').experimental).toBeUndefined()
  })

  it('is experimental until the base length is measured (undefined = not validated)', () => {
    // poseAssetCsvValidated with no measured base — symmetric with G8.1.
    expect(poseAssetCsvValidated(makeCharacter(), '2.0')).toBe(false)
    expect(poseAssetCsvValidated(makeCharacter(), '2.0', 328)).toBe(true)
  })

  it('an UNMEASURED GP with GP included is not validated (same polarity as the base)', () => {
    // A dead `gpFrames !== undefined` escape used to wave an unmeasured GP
    // through as validated — the opposite polarity of the base check. Every
    // caller measures gp, so unmeasured now uniformly means "not validated".
    const sections = makeSections()
    sections.GEN.enabled = true
    const character = makeCharacter({ sections })
    expect(poseAssetCsvValidated(character, '2.0', 328)).toBe(false)
    expect(poseAssetCsvValidated(character, '2.0', 328, 104)).toBe(true)
    // GP not included → the gp measurement stays irrelevant either way.
    expect(poseAssetCsvValidated(makeCharacter(), '2.0', 328, undefined)).toBe(true)
  })

  it('stays experimental when PHY preset is on but the physics block measures ≠ 43', () => {
    // The fixed PHY block splices as 43 baked rows renumbered from
    // presetEndFrame — a physics asset that measures differently would shift
    // every custom frame after it, so it de-validates the CSV instead.
    const sections = makeSections()
    sections.PHY.enabled = true
    sections.PHY.mode = 'preset'
    const file = toPoseAssetCsv(makeCharacter({ sections }), { ...FRAMES, phys: 40 }, '2.0')
    expect(file.experimental).toBe(true)
  })

  it('ignores the phys length when PHY is off (no physics block is spliced)', () => {
    expect(toPoseAssetCsv(makeCharacter(), { ...FRAMES, phys: 40 }, '2.0').experimental).toBeUndefined()
  })

  it('an UNMEASURED phys with PHY preset on is not validated (same polarity as base/GP)', () => {
    const sections = makeSections()
    sections.PHY.enabled = true
    sections.PHY.mode = 'preset'
    const character = makeCharacter({ sections })
    expect(poseAssetCsvValidated(character, '2.0', 328, undefined)).toBe(false)
    expect(poseAssetCsvValidated(character, '2.0', 328, undefined, 43)).toBe(true)
  })
})

// The product invariant, guarded across a config matrix: the Houdini PoseAsset CSV
// and the Daz-side script derive every custom frame's position from the SAME
// measured preset-block lengths, so the two artifacts can't drift. (Only three
// configs were hand-checked before; this proves the property, not just examples.)
describe('frame alignment: PoseAsset CSV ↔ Daz config (no drift)', () => {
  const cases: Array<{ label: string; patch: (s: RomSections) => void }> = [
    { label: 'base only', patch: () => {} },
    { label: 'GEN (GP)', patch: (s) => { s.GEN.enabled = true } },
    {
      label: 'GEN + PHY',
      patch: (s) => { s.GEN.enabled = true; s.PHY.enabled = true; s.PHY.mode = 'preset' },
    },
    { label: 'base-less (FBM only)', patch: (s) => { s.JCM.enabled = false } },
    {
      // GP/PHY preset blocks WITHOUT a base ROM: presetEndFrame starts from -1
      // (no base) and still sums the gp + phys terms, so the first custom frame
      // lands at 104 + 43 = 147 in BOTH artifacts.
      label: 'base-less GEN + PHY (preset blocks without a base ROM)',
      patch: (s) => {
        s.JCM.enabled = false
        s.FAC.enabled = false
        s.GEN.enabled = true
        s.PHY.enabled = true
        s.PHY.mode = 'preset'
      },
    },
  ]
  for (const { label, patch } of cases) {
    it(`custom frames start at the measured preset offset — ${label}`, () => {
      const sections = makeSections()
      patch(sections)
      const character = makeCharacter({ sections })
      const offset = presetFrameCount(sections, character.gender, FRAMES)

      // Houdini side: the first custom (FBM) row lands at exactly that offset.
      const firstFbm = toPoseAssetCsv(character, FRAMES)
        .content.trimEnd()
        .split('\n')
        .find((l) => l.startsWith('FBM,'))
      expect(firstFbm).toBe(`FBM,${offset},BodyTone,`)

      // Daz side: the script carries the SAME measured preset lengths, and its
      // inline custom frames are 0-based — so the runtime places that block at the
      // identical absolute frame (offset + 0). Same inputs → no drift, by construction.
      const cfg = characterConfig(toCharacterScriptDsa(character, {}, FRAMES).content)
      expect(cfg.presetFrames).toEqual(FRAMES)
      expect(cfg.extraFrames.frames[0].frame).toBe(0)
    })
  }
})

describe('exporter integration', () => {
  /** A character with one reference-skeleton FBM pose and no GEN preset (so the
   *  CSV carries no template GEN rows to confuse the reference-frame check). */
  function withReferencePose(overrides: Partial<Character> = {}): Character {
    const sections = makeSections()
    sections.GEN.enabled = false
    sections.FBM.groups[0].poses[0].boneScaleRef = true
    return makeCharacter({ sections, ...overrides })
  }

  it('referenceFrames matches the CSV frames of the reference-skeleton poses', () => {
    const character = withReferencePose()
    const csvRefFrames = toPoseAssetCsv(character, FRAMES)
      .content.split('\n')
      .map((line) => line.split(','))
      .filter((c) => ['FBM', 'MIS', 'GEN'].includes(c[0]) && (c[3] ?? '').trim() !== '')
      .map((c) => Number(c[1]))
      .sort((a, b) => a - b)
    expect(csvRefFrames.length).toBe(1)
    expect(referenceFrames(character, FRAMES)).toEqual(csvRefFrames)
  })

  it('appends a doExport call (forward-slashed path, reference frames) when an export path is set', () => {
    const character = withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' })
    const content = toExportScriptDsa(character, FRAMES).content
    const refs = referenceFrames(character, FRAMES).join(' ')
    expect(content).toContain('findAction("DazToHueExporterAction")')
    expect(content).toContain('var dthExportDir = "X:/exports/electra";')
    // The frames ride a variable now — a ROM-override scene swaps in its own
    // merged list (see the per-scene test below); without overrides the base
    // list is the only value the variable ever holds.
    expect(content).toContain(`var dthRefFrames = "${refs}";`)
    expect(content).toContain('dthExportAction.doExport(dthExportDir, dthExportName, dthRefFrames, false)')
    expect(content).not.toContain('dthRefFramesByScene')
  })

  it('clears the previous export set BEFORE doExport (runtime v69)', () => {
    // Measured 2026-08-11 (DS4 exporter 2.0.2): doExport with its output files
    // already present skips the per-frame ROM walk and rewrites them as one
    // static frame — no error anywhere. The emitted script deletes the set's
    // own name patterns first, so the exporter always sees an empty target.
    const content = toExportScriptDsa(
      withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' }),
      FRAMES,
    ).content
    // The set's own patterns, nothing else in the folder.
    expect(content).toContain('dthName == dthExportName + ".abc"')
    expect(content).toContain('dthName == dthExportName + "_experimental_rom.fbx"')
    expect(content).toContain('dthName.indexOf(dthExportName + "_Hair_") == 0')
    expect(content).toContain('dthOldRef.indexOf(dthExportName + "_frame_") != 0')
    // Ordering is the point: the clear must run before the exporter does.
    const clearAt = content.indexOf('var dthOldSetDir')
    const exportAt = content.indexOf('dthExportAction.doExport(')
    expect(clearAt).toBeGreaterThan(-1)
    expect(exportAt).toBeGreaterThan(clearAt)
    // …and (v85) the clear is a MOVE-ASIDE, not a delete: a run that fails
    // after it must put the previous set back (measured 2026-08-18: a failed
    // re-export left the set's folder empty and Houdini's auto-loading
    // PoseAsset CSV gone with it). The restore-or-purge runs AFTER doExport,
    // keyed on the exporter's own .dth landing.
    expect(content).toContain('var dthPrevSuffix = ".dthprev";')
    const finishAt = content.indexOf('dthFinishPreviousSet(dthExportDir, !dthExportLanded);')
    expect(finishAt).toBeGreaterThan(exportAt)
    expect(content).toContain('the previous export files were put back untouched')
  })

  it('the finish step lists through a FRESH DzDir — the swept one is stale by then (runtime v100)', () => {
    // Measured 2026-08-21, live: handed the DzDir the move-aside had already
    // listed through, the finish step did NOTHING — a successful export kept
    // every backup it made, and a FAILED one never got the previous set back
    // (the first failure ever to reach that code, once the exporter stopped
    // killing the script engine). That object's entryList() still answered
    // with the pre-rename listing, which cannot contain a single ".dthprev"
    // name. So the finish step takes a PATH and opens its own DzDir; passing
    // an already-listed one is the bug, and these two assertions are what say
    // so.
    const content = toExportScriptDsa(
      withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' }),
      FRAMES,
    ).content
    expect(content).toContain('var dthFinishPreviousSet = function (dthDirPath, dthRestore) {')
    expect(content).toContain('var dthDirObj = new DzDir(dthDirPath);')
    // The callers hand over paths — never the swept DzDir.
    expect(content).not.toContain('dthFinishPreviousSet(dthOldSetDir')
    expect(content).not.toContain('dthFinishPreviousSet(dthOldRefDir')
    expect(content).toContain('dthFinishPreviousSet(dthExportDir + "/Reference Skeletons"')
  })

  it('an existing .dthprev is the LAST GOOD COPY — the corpse beside it is dropped, not it', () => {
    // Measured 2026-08-19: the DTH Exporter aborted with "Could not create
    // alembic archive", leaving a 0-byte .dth and a 29 MB fragment of an
    // 807 MB Alembic — and, because the run died before its finish step, the
    // real set still parked as .dthprev. `dthMoveAside` used to DELETE that
    // backup to make room for the fragment, on the theory that a live file is
    // always the newer good state. The next export would have destroyed the
    // only surviving copy.
    const content = toExportScriptDsa(
      withReferencePose({ name: 'Electra', exportPath: 'X:/exports/e' }),
      FRAMES,
    ).content
    // The guard: backup present -> remove the LIVE name, and return before the
    // rename that would overwrite the backup.
    expect(content).toContain('if (dthDirObj.exists(dthPrevName)) {')
    expect(content).toContain(
      'return new DzFile(dthDirObj.absoluteFilePath(dthName)).remove();',
    )
    // …and the old wording must be gone, or the next reader re-derives it.
    expect(content).not.toContain('the live file is the newer good state')
    expect(content).not.toContain(
      'if (dthDirObj.exists(dthPrevName)) new DzFile(dthDirObj.absoluteFilePath(dthPrevName)).remove();',
    )
  })

  it('a hair backup is not mistaken for live output — .dthprev cannot stack', () => {
    // `dthOwnSetFile` matched the hair alembics on a SUBSTRING, so
    // "<name>_Hair_X_grooms.abc.dthprev" matched too and got parked AGAIN. The
    // measured project carried .dthprev.dthprev and
    // .dthprev.dthprev.dthprev.dthprev copies and no live hair alembic at all.
    const content = toExportScriptDsa(
      withReferencePose({ name: 'Electra', exportPath: 'X:/exports/e' }),
      FRAMES,
    ).content
    expect(content).toContain('dthEndsWith(dthName, "_grooms.abc")')
    expect(content).not.toContain('dthName.indexOf("_grooms.abc") > 0')
    // The helper is an END test, not "contains".
    expect(content).toContain('return dthAt >= 0 && dthName.lastIndexOf(dthTail) == dthAt;')
  })

  it('files an export failure under the open scene RUN of a v2 log, never only the top level', () => {
    // The studio's reader flattens runs[].errors and ANDs runs[].ok whenever a
    // v2 log exists — a top-level-only errors push is invisible to it, which is
    // how a bulk run with a broken exporter completed every scene, exported
    // nothing, and said nothing (the exact pre-v49 failure this channel was
    // built to prevent).
    const content = toExportScriptDsa(
      withReferencePose({ exportPath: 'X:\\exports\\e' }),
      FRAMES,
      'C:/meta',
    ).content
    expect(content).toContain('dthLogRun[dthLogChan].push(String(dthLogMsg));')
    expect(content).toContain('dthLogRun.ok = false;')
    expect(content).toContain('dthLogRec.ok = false;')
  })

  it('a CSV delivery failure reaches the run log, not just the console', () => {
    const content = toExportScriptDsa(
      withReferencePose({ exportPath: 'X:\\exports\\e' }),
      FRAMES,
      'C:/meta',
    ).content
    expect(content).toContain('dthExportAlert("The PoseAsset CSV could not be written to "')
    expect(content).toContain('dthExportLogProblem("The PoseAsset CSV " + dthCsvName + " was not found')
  })

  it('the catastrophic-failure log merges a v2 log per scene instead of truncating it', () => {
    // In a batch, scene B's wrong-scene abort must never destroy what scene A's
    // run already recorded — the same replace-own-scene rule as the runtime's
    // writeRunLog, inlined because the failure paths can't rely on the runtime
    // being present.
    const content = toCharacterScriptDsa(withReferencePose(), {}, FRAMES, 'C:/meta').content
    expect(content).toContain('function dthWriteFailureLog')
    expect(content).toContain('runs: dthKeepRuns')
    expect(content).toContain('dthKeepRuns.push(dthOldRun);')
  })

  it('the catastrophic-failure log ALWAYS tags its scene — there is no untagged shape left', () => {
    // The v1 fallback this replaced fired whenever there was no previous log to
    // merge — which is the COMMON case, because the studio deletes the transport
    // as it ingests: a second run after the first had been read wrote its
    // failure with no `scene` at all, and the run report then showed a problem
    // it could attribute to no scene (measured 2026-08-14 on a real run).
    const content = toCharacterScriptDsa(withReferencePose(), {}, FRAMES, 'C:/meta').content
    expect(content).toContain('scene: dthFailScene')
    expect(content).toContain('logVersion: 2')
    expect(content).not.toContain('logVersion: 1')
  })

  it('the runtime-missing report says whether the runtime is actually THERE', () => {
    // The two causes need opposite advice, and a failed include() logs nothing
    // in Daz — so this probe is the only evidence such a run leaves behind.
    // Telling a user to reinstall an install that was never broken is how the
    // one measured occurrence (2026-08-14) sent its reader the wrong way.
    const content = toCharacterScriptDsa(withReferencePose(), {}, FRAMES, 'C:/meta').content
    expect(content).toContain('function dthRuntimeMissingError')
    expect(content).toContain('bThere = new DzFile(sPath).exists();')
    expect(content).toContain('dthWriteFailureLog(dthRuntimeMissingError());')
    // Present → a retry, absent → a reinstall.
    expect(content).toContain('Nothing is broken on disk: run the export again.')
    expect(content).toContain('Reinstall it from DTH Character Studio')
  })

  it('scene-suffixes the doExport figure name at run time (runtime v40)', () => {
    const character = withReferencePose({
      name: 'Kira',
      exportPath: 'X:\\exports\\kira',
      scenePath: 'X:\\p\\daz3d\\primary\\Kira.duf',
    })
    const content = toExportScriptDsa(character, FRAMES, 'D:\\lib\\Kira').content
    // Base name declared from the sanitized character name…
    expect(content).toContain('var dthExportName = "Kira";')
    // …suffixed with the resolved export subfolder — EXCEPT for the primary
    // scene, whose files keep the bare base name ("Kira", not "Kira_Primary")
    // while still exporting into its subfolder.
    expect(content).toContain(
      'if (dthExportSub != "" && dthExportSceneKey != "x:/p/daz3d/primary/kira.duf") {',
    )
    // Each subfolder segment is capitalized ("summertide" → "Summertide";
    // nesting "/" → "_", commas → " " — a comma would split the CSV column).
    expect(content).toContain('dthSfSeg.charAt(0).toUpperCase() + dthSfSeg.substring(1)')
    expect(content).toContain('dthExportName = dthExportName + "_" + dthExportSuffix.join("_");')
    // …and the CSV copy resolves the name token with the SAME value, right
    // beside the dir token.
    expect(content).toContain('dthCsvText.split("{{DTH_EXPORT_NAME}}").join(dthExportName)')
  })

  it('omits the export call when no export path is set', () => {
    expect(toCharacterScriptDsa(makeCharacter(), {}, FRAMES).content).not.toContain('doExport')
  })

  it('always nests the export under the per-scene subfolder map (runtime v37)', () => {
    const character = withReferencePose({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
      scenePath: 'X:\\proj\\Electra\\daz3d\\primary\\Electra.duf',
      extraScenes: ['X:\\proj\\Electra\\daz3d\\Armor\\Electra_Armor.duf'],
    })
    const content = toExportScriptDsa(character, FRAMES, undefined, 'X:\\proj\\Electra\\daz3d')
      .content
    // The embedded map carries each scene's OWN subfolder below the scenes root…
    expect(content).toContain('"x:/proj/electra/daz3d/primary/electra.duf":"primary"')
    expect(content).toContain('"x:/proj/electra/daz3d/armor/electra_armor.duf":"Armor"')
    expect(content).toContain('dthExportDir = dthExportDir + "/" + dthExportSub')
    // …with the scene-stem fallback kept for a scene missing from the map.
    expect(content).toContain('completeBaseName()')
  })

  it('the export dir is FLAT — no Houdini-project layer anywhere (schema v29)', () => {
    const character = withReferencePose({
      name: 'Ita',
      exportPath: 'X:\\p\\Ita\\houdini\\daz-export',
      scenePath: 'X:\\p\\daz3d\\primary\\Ita.duf',
      extraScenes: ['X:\\p\\daz3d\\Beach\\Beach.duf'],
    })
    const content = toExportScriptDsa(character, FRAMES).content
    // The scene subfolder is appended to the export dir DIRECTLY: the v27
    // <project>/dth-export nesting (and its whole run-time resolution) is gone.
    expect(content).toContain('dthExportDir = dthExportDir + "/" + dthExportSub')
    expect(content).not.toContain('dthExportProj')
    expect(content).not.toContain('/dth-export"')
    // The doExport name suffix is still the SCENE subfolder.
    expect(content).toContain('var dthExportName = "Ita";')
  })

  it('sceneExportSubfolders: root-dwelling and out-of-root scenes fall back to their stem', () => {
    const character = makeCharacter({
      scenePath: 'X:\\proj\\Electra\\daz3d\\Electra.duf', // legacy: directly in the root
      extraScenes: [
        'X:\\proj\\Electra\\daz3d\\Armor\\Electra_Armor.duf', // in its own subfolder
        'X:\\elsewhere\\Beach.duf', // linked in place, outside the root
      ],
    })
    expect(sceneExportSubfolders(character, 'X:\\proj\\Electra\\daz3d')).toEqual({
      'x:/proj/electra/daz3d/electra.duf': 'Electra',
      'x:/proj/electra/daz3d/armor/electra_armor.duf': 'Armor',
      'x:/elsewhere/beach.duf': 'Beach',
    })
    // No root threaded (pure/legacy callers) → every scene by stem.
    expect(sceneExportSubfolders(character)).toEqual({
      'x:/proj/electra/daz3d/electra.duf': 'Electra',
      'x:/proj/electra/daz3d/armor/electra_armor.duf': 'Electra_Armor',
      'x:/elsewhere/beach.duf': 'Beach',
    })
  })

  it('sceneExportSubfolders: two scenes sharing one subfolder fall back to stems, nesting mirrors', () => {
    const character = makeCharacter({
      scenePath: 'X:\\p\\daz3d\\shared\\A.duf',
      extraScenes: ['X:\\p\\daz3d\\shared\\B.duf', 'X:\\p\\daz3d\\outfits\\beach\\C.duf'],
    })
    expect(sceneExportSubfolders(character, 'X:\\p\\daz3d')).toEqual({
      // Same subfolder would overwrite each other's export — stems instead.
      'x:/p/daz3d/shared/a.duf': 'A',
      'x:/p/daz3d/shared/b.duf': 'B',
      // A nested subfolder mirrors as a nested export path.
      'x:/p/daz3d/outfits/beach/c.duf': 'outfits/beach',
    })
  })

  it('copies the PoseAsset CSV from the character folder into the resolved export dir', () => {
    const character = withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' })
    const content = toExportScriptDsa(character, FRAMES, 'D:\\lib\\Electra').content
    expect(content).toContain('var dthCsvName = "Electra_pose_asset.csv";')
    expect(content).toContain('var dthCsvSrcDir = new DzDir("D:/lib/Electra");')
    // A read-replace-write (not a move): the source survives for the next scene's
    // export, and the {{DTH_EXPORT_DIR}} token resolves through dthRefDir —
    // which is the run-time export dir unless $HIP-relative refs are on.
    expect(content).toContain('dthCsvText.split("{{DTH_EXPORT_DIR}}").join(dthRefDir)')
    expect(content).toContain('var dthRefDir = dthExportDir;')
    expect(content).not.toContain('$HIP')
    expect(content).not.toContain('.move(')
    // …and with a `hipRefPrefix`, the emitted script swaps the absolute export
    // ROOT for that `$HIP`-anchored prefix, keeping whatever scene subfolder
    // the run resolved. WHAT prefix (if any) is the HOST's call — it derives
    // it from where the linked `.hip`s live relative to the export root
    // (hipRefPrefixFor, tested in @dth/web) — so the pure core simply obeys
    // it here.
    const hipContent = toExportScriptDsa(
      {
        ...character,
        exportPath: 'X:/exports/electra',
        houdiniProjects: ['D:/lib/Electra/houdini/Electra.hiplc'],
      },
      FRAMES,
      'D:\\lib\\Electra',
      undefined,
      false,
      '$JOB/houdini/daz-export',
    ).content
    expect(hipContent).toContain('var dthRefRootAbs = "X:/exports/electra";')
    expect(hipContent).toContain(
      'dthRefDir = "$JOB/houdini/daz-export" + dthExportDir.substr(dthRefRootAbs.length);',
    )
    // Delivered under the export set's own scene-suffixed base name, into the
    // resolved export dir (scene subfolder included).
    expect(content).toContain('var dthCsvDstName = dthExportName + "_pose_asset.csv";')
    expect(content).toContain('dthCsvDstDir.absoluteFilePath(dthCsvDstName)')
  })

  it('sceneExportName mirrors the run-time dthExportName rule', () => {
    const c = { name: 'Kira', scenePath: 'X:\\p\\daz3d\\primary\\Kira.duf' }
    // Primary and subfolder-less scenes keep the bare base name.
    expect(sceneExportName(c, 'x:/p/daz3d/primary/kira.duf', 'primary')).toBe('Kira')
    expect(sceneExportName(c, 'x:/elsewhere/x.duf', '')).toBe('Kira')
    // Non-primary: capitalized subfolder, nested '/' → '_' per segment.
    expect(sceneExportName(c, 'x:/p/daz3d/summertide/s.duf', 'summertide')).toBe('Kira_Summertide')
    expect(sceneExportName(c, 'x:/p/daz3d/outfits/beach/c.duf', 'outfits/beach')).toBe(
      'Kira_Outfits_Beach',
    )
  })

  it('omits the CSV copy when the character folder is unknown', () => {
    const character = withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' })
    // No charFolderAbs (pure/web context): export runs, but no copy block.
    expect(toExportScriptDsa(character, FRAMES).content).not.toContain('dthCsvSrcDir')
  })

  it('an export dir always yields SEPARATE ROM_ and Export_ scripts', () => {
    // Schema v38: there is no combined shape any more. The visible ROM script
    // builds the ROM and stops, whatever else is configured — exporting is the
    // standalone Export_ script's job, so a re-export costs no ROM rebuild.
    const character = withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' })
    const rom = toCharacterScriptDsa(character, {}, FRAMES, 'D:\\lib\\Electra')
    expect(rom.fileName).toBe('ROM_Electra_G9.dsa')
    expect(rom.content).toContain('ApplyDTHCharacter(')
    expect(rom.content).not.toContain('doExport')
    expect(rom.content).not.toContain('dthBulkExport')

    const files = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra')
    expect(files.map((f) => f.fileName)).toEqual([
      'ROM_Electra_G9.dsa',
      'Export_Electra_G9.dsa',
      '.Bulk_ROM_Export.dsa',
      '.Bulk_Export_Only.dsa',
      '.Bulk_Hair_Export.dsa',
      '.Build_ROM_Animation.dsa',
      'Electra_pose_asset.csv',
    ])
    // The export that used to ride the ROM script now lives — unchanged, same
    // dthRomOk-free entry — in the standalone one.
    const exportScript = files.find((f) => f.fileName === 'Export_Electra_G9.dsa')
    expect(exportScript?.content).toContain('doExport')
    expect(exportScript?.content).not.toContain('ApplyDTHCharacter(')
  })

  it('every carrier can be INTERRUPTED — flag baked, probed at each stop point', () => {
    const character = withReferencePose({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
    })
    const files = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra')
    const flag = 'D:/lib/Electra/.dth_export_cancel'
    // Runtime v73: the interrupt flag rides every carrier the Runner executes
    // — the ROM/bulk one, the export-only one, and the visible scripts built
    // by the same builders. `cancelFlagPath` is the ONE rule for where it is.
    expect(cancelFlagPath('D:\\lib\\Electra')).toBe(flag)
    for (const name of [
      '.Bulk_ROM_Export.dsa',
      '.Bulk_Export_Only.dsa',
      '.Bulk_Hair_Export.dsa',
      '.Build_ROM_Animation.dsa',
    ]) {
      const carrier = files.find((f) => f.fileName === name)
      expect(carrier, name).toBeDefined()
      expect(carrier?.content, name).toContain(`var dthCancelPath = "${flag}";`)
      expect(carrier?.content, name).toContain('function dthCancelRequested()')
      // Stop point 1 — the scene never starts: a row the Runner reaches after
      // the interrupt skips its whole scene, and SAYS so.
      expect(carrier?.content, name).toContain('} else if (dthCancelRequested()) {')
      expect(carrier?.content, name).toContain('skipped - the export was interrupted')
    }
    // Stop point 2 — the ROM built but the export must not follow it.
    const bulk = files.find((f) => f.fileName === '.Bulk_ROM_Export.dsa')
    expect(bulk?.content).toContain(
      'var dthCancelledAfterRom = dthRomOk === true && dthCancelRequested();',
    )
    expect(bulk?.content).toContain('if (dthRomOk === true && !dthCancelledAfterRom) {')
    // Stop point 3 lives in the RUNTIME (block boundaries + the frame loop),
    // which reads the path from the config rather than the script text.
    expect(bulk?.content).toContain(`"cancelPath": "${flag}"`)
  })

  it('a script generated without a meta folder is simply uninterruptible', () => {
    // Pure/web contexts have no filesystem behind them: there is nowhere to
    // put a flag, so nothing probes one and the emitted behaviour is exactly
    // what it was before the feature.
    const character = withReferencePose({ name: 'Electra', exportPath: 'X:\\exports\\electra' })
    const bulk = generateAll(character, {}, FRAMES).find(
      (f) => f.fileName === '.Bulk_ROM_Export.dsa',
    )
    expect(cancelFlagPath(undefined)).toBe('')
    expect(bulk?.content).toContain('var dthCancelPath = "";')
    expect(bulk?.content).not.toContain('"cancelPath"')
  })

  it('the hidden .Bulk_ROM_Export.dsa always builds AND exports everything', () => {
    // The visible scripts are one job each; this hidden carrier is the ONLY one
    // that does the whole job in a single unattended pass.
    const character = withReferencePose({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
      sceneOverrides: [
        { scenePath: 'X:\\proj\\Electra\\daz3d\\Electra.duf', rom: {}, hair: [{ nodeLabel: 'Ponytail' }] },
      ],
    })
    const bulk = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra').find(
      (f) => f.fileName === '.Bulk_ROM_Export.dsa',
    )
    expect(bulk).toBeDefined()
    expect(bulk?.icon).toBeUndefined() // hidden: no Content Library tile
    expect(bulk?.content).toContain('DTH BULK ROM+Export for Electra')
    expect(bulk?.content).toContain('ApplyDTHCharacter(')
    expect(bulk?.content).toContain('doExport')
    expect(bulk?.content).toContain('if (dthRomOk === true) {')
    // The hair pass rides unconditionally in this carrier (hairPass forced on;
    // the visible scripts leave hair to Export_Hair_) — but it is still
    // gated (v85) on the main export having LANDED: over a restored previous
    // set the grooms would mix one run's hair with another run's body.
    expect(bulk?.content).toContain('The hair pass: the Export_Hair per-item export')
    expect(bulk?.content).toContain('Main export did not land - hair export skipped.')
    expect(bulk?.content).not.toContain('dthBulkExport')
    // Runtime v88: the v71 dthSettle pauses are gone — no generated carrier
    // sleeps at the automation seams anymore (they cost up to ~2 s per scene
    // and never had a measured failure behind them).
    expect(bulk?.content).not.toContain('dthSettle')
    const exportOnly = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra').find(
      (f) => f.fileName === '.Bulk_Export_Only.dsa',
    )
    expect(exportOnly?.content).not.toContain('dthSettle')
    // No export dir → no bulk script at all (DTH Export needs one anyway).
    const files = generateAll(withReferencePose({ name: 'Electra' }), {}, FRAMES)
    expect(files.map((f) => f.fileName)).toEqual([
      'ROM_Electra_G9.dsa',
      '.Build_ROM_Animation.dsa',
      'Electra_pose_asset.csv',
    ])
  })

  it('the hidden .Bulk_Export_Only.dsa exports everything WITHOUT rebuilding the ROM', () => {
    // Hair rides along here, exactly like in its ROM+export twin — the visible
    // Export_ script is the one that leaves grooms to Export_Hair_.
    const character = withReferencePose({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
      scenePath: 'X:\\proj\\Electra\\daz3d\\Electra.duf',
      sceneOverrides: [
        { scenePath: 'X:\\proj\\Electra\\daz3d\\Electra.duf', rom: {}, hair: [{ nodeLabel: 'Ponytail' }] },
      ],
    })
    const only = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra').find(
      (f) => f.fileName === '.Bulk_Export_Only.dsa',
    )
    expect(only).toBeDefined()
    expect(only?.icon).toBeUndefined() // hidden: no Content Library tile
    expect(only?.content).toContain('doExport')
    expect(only?.content).toContain('The hair pass: the Export_Hair per-item export')
    // The whole point: no ROM build, and so no ROM-scene save either.
    expect(only?.content).not.toContain('ApplyDTHCharacter(')
    expect(only?.content).not.toContain('_ROM.duf"')
    // Its rows open the SAVED ROM animation, so the script must resolve that
    // file back to the source scene before any scene-keyed lookup — including
    // the wrong-scene guard, which would otherwise call it foreign and refuse.
    expect(only?.content).toContain('var dthRomSourceScenes = {')
    expect(only?.content).toContain(
      '"x:/proj/electra/daz3d/rom-animations/electra_rom.duf": "X:/proj/Electra/daz3d/Electra.duf"',
    )
    expect(only?.content).toContain('dthOpenSceneFile = dthRomSourceHit;')
    // No export dir → no export-only script (nothing to export into).
    expect(
      generateAll(withReferencePose({ name: 'Electra' }), {}, FRAMES).map((f) => f.fileName),
    ).not.toContain('.Bulk_Export_Only.dsa')
  })

  it('the hidden .Bulk_Hair_Export.dsa runs ONLY the per-item hair pass, unattended', () => {
    const character = withReferencePose({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
      scenePath: 'X:\\proj\\Electra\\daz3d\\Electra.duf',
      sceneOverrides: [
        { scenePath: 'X:\\proj\\Electra\\daz3d\\Electra.duf', rom: {}, hair: [{ nodeLabel: 'Ponytail' }] },
      ],
    })
    const hair = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra').find(
      (f) => f.fileName === '.Bulk_Hair_Export.dsa',
    )
    expect(hair).toBeDefined()
    expect(hair?.icon).toBeUndefined() // hidden: no Content Library tile
    // The whole point: the hair loop and NOTHING else — no ROM build, no
    // skeleton/mesh export, no CSV delivery.
    expect(hair?.content).toContain('doExportAlembicGroomPoses(dthExportDir, dthHairName, false)')
    expect(hair?.content).not.toContain('ApplyDTHCharacter(')
    expect(hair?.content).not.toContain('doExport(')
    expect(hair?.content).not.toContain('_pose_asset.csv')
    // Unattended: the Runner drives it — a modal would block the whole batch.
    expect(hair?.content).not.toContain('MessageBox')
    // …and the finished pass closes the 2-step progress scale itself.
    expect(hair?.content).toContain('dthProgressLog(100, "hair items exported");')
    // The visible standalone script keeps its modals — same builder, so the
    // two passes cannot drift, but only the carrier goes silent.
    const visible = generateAll(character, {}, FRAMES, 'D:\\lib\\Electra').find(
      (f) => f.fileName === 'Export_Hair_Electra_G9.dsa',
    )
    expect(visible?.content).toContain('MessageBox.critical')
    expect(visible?.content).not.toContain('dthProgressLog')
    // No export dir → no hair carrier (nothing to export into).
    expect(
      generateAll(withReferencePose({ name: 'Electra' }), {}, FRAMES).map((f) => f.fileName),
    ).not.toContain('.Bulk_Hair_Export.dsa')
  })

  it('the standalone Export_ script re-exports without rebuilding the ROM', () => {
    const character = withReferencePose({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
    })
    const rom = toCharacterScriptDsa(character, {}, FRAMES, 'D:\\lib\\Electra')
    expect(rom.fileName).toBe('ROM_Electra_G9.dsa')
    expect(rom.content).toContain('ApplyDTHCharacter(')
    // The visible ROM script carries no export at all — a bulk run executes the
    // hidden .Bulk_ROM_Export.dsa instead.
    expect(rom.content).not.toContain('doExport')
    expect(rom.content).not.toContain('dthBulkExport')

    const exportScript = toExportScriptDsa(character, FRAMES, 'D:\\lib\\Electra')
    expect(exportScript.fileName).toBe('Export_Electra_G9.dsa')
    expect(exportScript.content).not.toContain('ApplyDTHCharacter(') // no ROM rebuild
    expect(exportScript.content).toContain('doExport')
    expect(exportScript.content).toContain('dthCsvText.split("{{DTH_EXPORT_DIR}}").join(dthRefDir)')
    // The standalone script resolves the scene-suffixed name the same way.
    expect(exportScript.content).toContain('var dthExportName = "Electra";')
    expect(exportScript.content).toContain('dthCsvText.split("{{DTH_EXPORT_NAME}}").join(dthExportName)')

    expect(generateAll(character, {}, FRAMES, 'D:\\lib\\Electra').map((f) => f.fileName)).toEqual([
      'ROM_Electra_G9.dsa',
      'Export_Electra_G9.dsa',
      '.Bulk_ROM_Export.dsa',
      '.Bulk_Export_Only.dsa',
      '.Bulk_Hair_Export.dsa',
      '.Build_ROM_Animation.dsa',
      'Electra_pose_asset.csv',
    ])
  })

  it('LEGACY_ROM_ANIMATIONS_FOLDER must differ from the new name, or the migration is a no-op', () => {
    // Shipped equal by a bulk rename in #629: the host renames `from` -> `to`,
    // so identical values silently stranded every already-saved ROM animation
    // in the old hidden folder while Daz began filling the new one.
    expect(LEGACY_ROM_ANIMATIONS_FOLDER).toBe('.ROM_Animations')
    expect(ROM_ANIMATIONS_FOLDER).toBe('rom-animations')
    expect(LEGACY_ROM_ANIMATIONS_FOLDER).not.toBe(ROM_ANIMATIONS_FOLDER)
  })

  it('orphanedRomAnimations: retires ROM animations whose scene was renamed', () => {
    // Measured on a real folder: renaming ItaDefault_G9_GP -> Ita_G9_GP left the
    // old trio behind, since a ROM animation is named after its source stem.
    const listing = [
      'ItaDefault_G9_GP_ROM.duf',
      'ItaDefault_G9_GP_ROM.duf.png',
      'ItaDefault_G9_GP_ROM.tip.png',
      'Ita_G9_GP_ROM.duf',
      'Ita_G9_GP_ROM.duf.png',
      'Ita_G9_GP_ROM.tip.png',
    ]
    expect(orphanedRomAnimations(listing, ['Ita_G9_GP'])).toEqual([
      'ItaDefault_G9_GP_ROM.duf',
      'ItaDefault_G9_GP_ROM.duf.png',
      'ItaDefault_G9_GP_ROM.tip.png',
    ])
    // Two scenes CAN share one folder — both stems are expected.
    expect(orphanedRomAnimations(listing, ['Ita_G9_GP', 'ItaDefault_G9_GP'])).toEqual([])
  })

  it('orphanedRomAnimations: sees dotted scene stems', () => {
    // romAnimationPath stems on the LAST dot ("Kira.v2.duf" → "Kira.v2_ROM.duf");
    // the old matcher stemmed on the FIRST dot, so a dotted stem's ROM animation
    // (and its two thumbnails) was invisible to this sweep forever.
    const listing = ['Kira.v2_ROM.duf', 'Kira.v2_ROM.duf.png', 'Kira.v2_ROM.tip.png']
    expect(orphanedRomAnimations(listing, ['Kira.v2'])).toEqual([])
    expect(orphanedRomAnimations(listing, ['Kira.v3'])).toEqual(listing)
  })

  it('orphanedRomAnimations: never touches what the studio did not write', () => {
    const listing = ['notes.txt', 'Ita_G9_GP.duf', 'render_ROM_final.png', 'Backup.zip']
    // Only <stem>_ROM.<ext> is ours; the folder is the user's to keep things in.
    expect(orphanedRomAnimations(listing, ['Ita_G9_GP'])).toEqual([])
    // Case-insensitive (Windows): a differently-cased stem is NOT an orphan.
    expect(orphanedRomAnimations(['ITA_G9_GP_rom.duf'], ['Ita_G9_GP'])).toEqual([])
  })

  it('verifies the ROM save by the file TIMESTAMP moving, not the return value (v49/v50)', () => {
    const character = withReferencePose({ name: 'Ita', exportPath: 'X:\\exports\\ita' })
    // The ROM-only CARRIER: since v103 the visible ROM_ script no longer saves
    // at all, so the save-verification machinery lives in the carriers alone.
    const content = toBuildRomAnimationScriptDsa(character, {}, FRAMES).content
    // Every Daz build disagrees about saveScene's return: bool, DzError (0 =
    // success), and void in DS4 — which logged a good save as a failure.
    expect(content).not.toContain('dthRomSaveRc')
    // But existence alone is a false POSITIVE: this file is overwritten every
    // run, so from the second run on a FAILED save would report success while
    // the stale previous ROM waits on disk to be exported as fresh.
    expect(content).toContain('dthRomMsBefore')
    expect(content).toContain('dthRomMsAfter != dthRomMsBefore')
    // A file that wasn't there before needs no timestamp…
    expect(content).toContain('if (!dthRomExisted) {')
    // …and an unreadable timestamp falls back to existence rather than crying wolf.
    expect(content).toContain('dthRomMsBefore < 0 || dthRomMsAfter < 0')
    // The failure message says what is actually on disk now.
    expect(content).toContain("it still holds the PREVIOUS run's ROM")
  })

  it('a skipped export is LOUD, and tells the two causes apart (v49)', () => {
    const character = withReferencePose({ name: 'Ita', exportPath: 'X:\\exports\\ita' })
    // charFolderAbs matters here — it is where the run-log path comes from.
    const content = toExportScriptDsa(character, FRAMES, 'X:\\p\\Ita').content
    // It used to only print(), so the ROM finished "successfully" and the user
    // was told nothing about the export never running.
    expect(content).toContain('dthExportAlert("The ROM was built, but the export did NOT run.')
    // Interactive carriers raise a real dialog through the shared channel…
    expect(content).toContain('MessageBox.critical(dthAlertMsg, "DTH Character Studio", "&OK")')
    // …and STILL record it, so the studio's report shows it when the user
    // switches back, and an existing ROM result is preserved rather than
    // overwritten (the log keeps its ok flag, frames and failed morphs).
    expect(content).toContain('dthExportLogProblem(dthAlertMsg)')
    expect(content).toContain('dthLogRec[dthLogChanV1].push(String(dthLogMsg))')
    // Daz 4 registers the exporter under another name, so a class-only lookup
    // reported "not installed" for a plugin that was right there.
    expect(content).toContain('dthCandidateName == "DazToHue_Action"')
    // Presence is NOT capability: some Exporter builds register the action but
    // expose no doExport, so THAT decides whether the export can run.
    expect(content).toContain('typeof dthExportAction.doExport == "function"')
    // Three states, three messages: exportable, present-but-unscriptable, absent.
    expect(content).toContain('Daz Studio 6 exporter plugin (1.8.1+)')
    expect(content).toContain('No DazToHue Exporter is registered')
  })

  it('the UNATTENDED carriers never raise a modal — it would block the batch (v49)', () => {
    const character = withReferencePose({
      name: 'Ita',
      exportPath: 'X:\\exports\\ita',
      scenePath: 'X:\\p\\daz3d\\primary\\Ita.duf',
    })
    // The Runner executes these with nobody present: a dialog does not warn,
    // it stops the batch on a click that never comes, and every remaining scene
    // waits behind it. Same alerts, print-only.
    for (const script of [
      toBulkRomExportScriptDsa(character, {}, FRAMES, 'X:\\p\\Ita'),
      toBulkExportOnlyScriptDsa(character, FRAMES, 'X:\\p\\Ita'),
    ]) {
      expect(script.content).toContain('dthExportAlert("The ROM was built, but the export did NOT run.')
      expect(script.content).not.toContain('MessageBox.critical(dthAlertMsg')
      // The run log is their ONLY channel — without it a bulk run on a Daz that
      // cannot export completes every scene, exports nothing, and says nothing.
      expect(script.content).toContain('dthExportLogProblem(dthAlertMsg)')
      expect(script.content).toContain('dth_rom_run_log.json')
    }
    // …while the hand-run carrier keeps the dialog. Since v38 that is the
    // Export_ script alone — the visible ROM script has no export to alert about.
    expect(toExportScriptDsa(character, FRAMES).content).toContain(
      'MessageBox.critical(dthAlertMsg',
    )
    expect(toCharacterScriptDsa(character, {}, FRAMES).content).not.toContain('dthAlertMsg')
  })

  it('saves the ROM scene into rom-animations before any export (runtime v40/v48)', () => {
    const character = withReferencePose({ name: 'Kira', exportPath: 'X:\\exports\\kira' })
    // The BULK carrier: since v38 it is the only script that both builds the ROM
    // and exports, so it is the only place the ordering can be observed at all.
    const content = toBulkRomExportScriptDsa(character, {}, FRAMES, 'D:\\lib\\Kira').content
    // The scene file is captured ONCE at script start — the save-as repoints
    // Scene.getFilename(), so the export lookups must never read it live.
    expect(content).toContain('var dthOpenSceneFile = String(Scene.getFilename());')
    expect(content).not.toMatch(/dthExportSceneKey = String\(Scene\.getFilename\(\)\)/)
    // The save: <sceneDir>/rom-animations/<stem>_ROM.duf, clean builds only.
    expect(content).toContain('if (dthRomOk === true && dthOpenSceneFile != "") {')
    expect(content).toContain('"/rom-animations"')
    expect(content).toContain('completeBaseName() + "_ROM.duf"')
    // …feature-detected — DS4's content-manager call when present, else DS6's
    // Scene.saveScene (DzContentMgr.saveScene does not exist in DS6; measured
    // 2026-07-30, runtime v42) — and it happens BEFORE the export runs.
    expect(content).toContain('App.getContentMgr().saveScene(dthRomSavePath)')
    expect(content.indexOf('Scene.saveScene(dthRomSavePath)')).toBeGreaterThan(-1)
    expect(content.indexOf('Scene.saveScene(dthRomSavePath)')).toBeLessThan(
      content.indexOf('doExport('),
    )
    // Every ROM-building CARRIER saves: the rom-only one (no export dir
    // needed) and the hidden bulk script alike.
    expect(
      toBuildRomAnimationScriptDsa(withReferencePose({ name: 'Kira' }), {}, FRAMES).content,
    ).toContain('"/rom-animations"')
    expect(toBulkRomExportScriptDsa(character, {}, FRAMES).content).toContain('"/rom-animations"')
    // The VISIBLE ROM_ script does NOT (runtime v103): a manual run is an
    // inspection — its save silently overwrote the flow-built ROM on disk and
    // repointed the open scene's filename to the _ROM.duf (reported
    // 2026-08-25). It builds the ROM on the timeline and stops.
    const visible = toCharacterScriptDsa(withReferencePose({ name: 'Kira' }), {}, FRAMES).content
    expect(visible).not.toContain('completeBaseName() + "_ROM.duf"')
    expect(visible).not.toContain('saveScene(dthRomSavePath)')
    expect(visible).toContain('No ROM-scene save (runtime v103)')
    // The ROM-less carrier never SAVES one — Export_ rebuilds nothing. (It does
    // name the rom-animations paths: every script embeds the map that resolves
    // an open ROM animation back to its source scene.)
    expect(toExportScriptDsa(character, FRAMES).content).not.toContain('_ROM.duf"')
  })

  it('no export dir → no export block and no bulk-run detection', () => {
    const character = withReferencePose({ name: 'Electra' })
    const content = toCharacterScriptDsa(character, {}, FRAMES, 'D:\\lib\\Electra').content
    expect(content).not.toContain('doExport')
    expect(content).not.toContain('dthBulkExport')
  })

  it('no export path → no Export_ script to split off in the first place', () => {
    const character = withReferencePose({ name: 'Electra' })
    const rom = toCharacterScriptDsa(character, {}, FRAMES, 'D:\\lib\\Electra')
    expect(rom.fileName).toBe('ROM_Electra_G9.dsa')
    expect(generateAll(character, {}, FRAMES).map((f) => f.fileName)).toEqual([
      'ROM_Electra_G9.dsa',
      '.Build_ROM_Animation.dsa',
      'Electra_pose_asset.csv',
    ])
  })
})

describe('groom items (hair kept out of the export)', () => {
  // Hair lives on the per-scene records now (schema v24): a hair-only record
  // never arms the override — it only feeds the groom map.
  const groomChar = (over: Partial<Character> = {}) =>
    makeCharacter({
      name: 'Electra',
      exportPath: 'X:\\exports\\electra',
      sceneOverrides: [
        { scenePath: 'X:\\scenes\\Karen.duf', rom: {}, hair: [{ nodeLabel: 'dForce Black Tie Cap' }] },
      ],
      ...over,
    })

  it('embeds the per-scene map and brackets the export with hide → run → show', () => {
    const content = toExportScriptDsa(groomChar(), FRAMES, 'D:\\lib\\Electra').content
    // The whole map is baked in (normalized keys); the OPEN scene resolves at run time.
    expect(content).toContain('"x:/scenes/karen.duf":["dForce Black Tie Cap"]')
    // Keyed on the CAPTURE, never the live filename (the ROM-scene save
    // repoints it, and an open ROM animation resolves back to its source there).
    expect(content).toContain('dthOpenSceneFile.split(')
    // No entry for the open scene → export as-is (a scene without groom is valid).
    expect(content).toContain('No hair list for the open scene - exporting as-is.')
    // HIDE → export → show. The DTH Exporter Plugin unparents any hidden child
    // node before exporting, so hiding excludes the groom from BOTH artifacts —
    // the script no longer unfit+unparents itself.
    const hideAt = content.indexOf('dthGroomHideTree(dthGroomNodes[dthGd])')
    const runAt = content.indexOf('dthRunExport();', hideAt)
    const restoreAt = content.indexOf('.setVisible(true)', runAt)
    expect(hideAt).toBeGreaterThan(-1)
    expect(runAt).toBeGreaterThan(hideAt)
    expect(restoreAt).toBeGreaterThan(runAt)
    // The detach path is gone — the script never touches parenting/fit anymore.
    expect(content).not.toContain('setFollowTarget(null)')
    expect(content).not.toContain('removeNodeChild(')
    // Restore runs even when the export throws; the CSV delivery rides inside.
    expect(content).toContain('} finally {')
    expect(content).toContain('dthCsvSrcDir')
  })

  it('brackets the standalone Export_ script with the same hide bracket', () => {
    const standalone = generateAll(groomChar(), {}, FRAMES, 'D:\\lib\\Electra').find(
      (f) => f.fileName === 'Export_Electra_G9.dsa',
    )
    expect(standalone?.content).toContain('dthGroomHideTree(dthGroomNodes[dthGd])')
    expect(standalone?.content).not.toContain('setFollowTarget(null)')
  })

  it('a missing groom item skips the export loud instead of shipping hair', () => {
    const content = toExportScriptDsa(groomChar(), FRAMES).content
    expect(content).toContain('if (!dthGroomNode) { dthGroomMissing = dthGroomLabels[dthGi]; break; }')
    expect(content).toContain('was not found in the scene')
  })

  it('emits no groom code without groom items, and blank labels count as none', () => {
    const plain = makeCharacter({ name: 'Electra', exportPath: 'X:\\exports\\electra' })
    expect(toExportScriptDsa(plain, FRAMES).content).not.toContain('dthGroom')
    const blank = groomChar({
      sceneOverrides: [{ scenePath: 'X:\\scenes\\Karen.duf', rom: {}, hair: [{ nodeLabel: '  ' }] }],
    })
    expect(toExportScriptDsa(blank, FRAMES).content).not.toContain('dthGroom')
  })

  it('generateAll emits the groom script only with an export path AND groom lists', () => {
    // The hidden hair CARRIER rides on the export path alone, deliberately NOT
    // on the groom lists: a scene whose list is filled after the last save
    // must still find its carrier on disk (the pass no-ops per scene without
    // one); the visible tile keeps the tighter gate.
    expect(generateAll(groomChar(), {}, FRAMES, 'D:\\lib\\Electra').map((f) => f.fileName)).toEqual([
      'ROM_Electra_G9.dsa',
      'Export_Electra_G9.dsa',
      '.Bulk_ROM_Export.dsa',
      '.Bulk_Export_Only.dsa',
      '.Bulk_Hair_Export.dsa',
      '.Build_ROM_Animation.dsa',
      'Export_Hair_Electra_G9.dsa',
      'Electra_pose_asset.csv',
    ])
    expect(generateAll(groomChar({ exportPath: '' }), {}, FRAMES).map((f) => f.fileName)).toEqual([
      'ROM_Electra_G9.dsa',
      '.Build_ROM_Animation.dsa',
      'Electra_pose_asset.csv',
    ])
  })

  it('the standalone hair export resolves the same flat scene subfolder', () => {
    // Grooms must land BESIDE the main export — same <exportPath>/<sub>/.
    const script = toGroomExportScriptDsa(groomChar())
    expect(script.content).toContain('dthExportDir = dthExportDir + "/" + dthExportSub')
    expect(script.content).not.toContain('dthExportProj')
  })

  it('the groom script exports each hair item on its own via the DOCUMENTED 3-arg export', () => {
    const script = toGroomExportScriptDsa(groomChar())
    expect(script.fileName).toBe('Export_Hair_Electra_G9.dsa')
    expect(script.content).toContain('"x:/scenes/karen.duf":["dForce Black Tie Cap"]')
    // Byte-identity of the emitted scene-lookup fold (backslash escapes intact):
    // the Daz-side `.split("\\")` must reach the script as exactly two
    // characters — an escaping regression here silently breaks the scene-path
    // match and the groom list resolves to [] for every scene.
    expect(script.content).toContain(
      '    var dthGroomByScene = {"x:/scenes/karen.duf":["dForce Black Tie Cap"]};\n' +
        '    var dthGroomScene = dthOpenSceneFile.split("\\\\").join("/").toLowerCase();\n' +
        '    var dthGroomLabels = dthGroomByScene[dthGroomScene] || [];',
    )
    // Per-item: loops the open scene's hair list, exporting each on its own as
    // "<Name>_Hair_<item>" (the 2-arg call crashes Daz — false is mandatory).
    expect(script.content).toContain('for (var dthHxI = 0; dthHxI < dthGroomLabels.length; dthHxI++)')
    expect(script.content).toContain('var dthHairName = "Electra_Hair_" + dthHairSlug(dthKeepLabel)')
    expect(script.content).toContain('doExportAlembicGroomPoses(dthExportDir, dthHairName, false)')
    expect(script.content).not.toContain('"Electra_groom"')
    expect(script.content).toContain('} finally {')
  })
})

describe('templateBakedPoseNames — the names the preset blocks reserve', () => {
  it('collects baked names with their group suffix applied, matching the CSV rows', () => {
    const names = templateBakedPoseNames(makeCharacter())
    // Flat RET rows (before any group header) carry no suffix.
    expect(names).toContain('RestPose')
    expect(names).toContain('UnrealPose')
    // JCMGROUP,0,0,ball_l is a LEFT group → its poses resolve with _l.
    expect(names).toContain('BallBD40_l')
    // GEN excluded while GP is off.
    expect(names.some((n) => n.startsWith('Fence'))).toBe(false)
  })

  it('includes the GP rows when GP is included and the PHY block when physics is on', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.PHY.enabled = true
    sections.PHY.mode = 'preset'
    const names = templateBakedPoseNames(makeCharacter({ sections }))
    // GENGROUP,0,0,1 (centre) precedes ClitorisErect → no suffix.
    expect(names).toContain('ClitorisErect')
    // The physics block's first group is LEFT (PHYGROUP,0,0,breast_l).
    expect(names).toContain('BreastOut_l')
  })

  it('is empty when no validated template applies (experimental layouts ship no baked rows)', () => {
    const sections = makeSections()
    sections.JCM.enabled = false
    expect(templateBakedPoseNames(makeCharacter({ sections }))).toEqual([])
    expect(templateBakedPoseNames(makeCharacter({ genesis: 'G8' }))).toEqual([])
  })

  it('feeds romValidationErrors: a custom FBM pose named after a baked GP pose is flagged', () => {
    // The finding-13c scenario: with GP included, a custom FBM pose called
    // "Fence01" would silently overwrite the baked GP morph in Unreal.
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.FBM.groups[0].poses[0].name = 'Fence01'
    sections.FBM.groups[0].poses[1].name = 'GluteUpDown' // Houdini-safe name
    const character = makeCharacter({ sections })
    const errs = romValidationErrors(character.sections, templateBakedPoseNames(character))
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatchObject({ section: 'FBM', field: 'name', relativeFrame: 0 })
    expect(errs[0].message).toMatch(/preset ROM/i)
    // Without GP the GEN names are not reserved — the same pose is fine.
    const noGp = makeSections()
    noGp.FBM.groups[0].poses[0].name = 'Fence01'
    noGp.FBM.groups[0].poses[1].name = 'GluteUpDown'
    const plain = makeCharacter({ sections: noGp })
    expect(romValidationErrors(plain.sections, templateBakedPoseNames(plain))).toEqual([])
  })
})

describe('presetPoses — the preset blocks itemised', () => {
  const withGen = (presetAssets: Array<string>, phys = false) => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.GEN.presetAssets = presetAssets
    sections.PHY.enabled = phys
    sections.PHY.mode = 'preset'
    return sections
  }
  const LINEAR_FRAMES = { ...FRAMES, base: 626 }
  const linearCharacter = () => {
    const sections = makeSections()
    sections.JCM.presetAssets = ['G9 LINEAR JCM FAC - Base.duf']
    return makeCharacter({ sections })
  }

  it.each([
    ['G9 with Golden Palace', makeCharacter({ sections: withGen(['GP9 - Golden Palace.duf']) }), FRAMES, '2.0' as const],
    ['G9 with Golden Palace and physics', makeCharacter({ sections: withGen(['GP9 - Golden Palace.duf'], true) }), FRAMES, '2.0' as const],
    ['G9 male with Dicktator', makeCharacter({ gender: 'male', sections: withGen(['DK9 - Dicktator.duf']) }), FRAMES, '2.0' as const],
    ['G9 linear', linearCharacter(), LINEAR_FRAMES, '2.0' as const],
    ['G8.1', makeCharacter({ genesis: 'G8.1' }), { base: 188, gp: 0, dk: 0, phys: 0 }, '' as const],
  ])('%s: exactly the preset frames, none of the custom ones', (_, character, frames, era) => {
    const poses = presetPoses(character, frames, era) ?? []
    const count = presetFrameCount(character.sections, character.gender, frames)
    expect(poses.map((pose) => pose.frame)).toEqual(Array.from({ length: count }, (_x, i) => i))
    // The very rows of the CSV, so the frames cannot drift from it.
    const csv = toPoseAssetCsv(character, frames, era).content
    expect(poses[0]).toEqual({ frame: 0, section: 'RET', group: '', name: 'RestPose' })
    expect(csv).toContain(`FBM,${count},BodyTone`)
  })

  it('names the group and applies its side', () => {
    const poses = presetPoses(makeCharacter({ sections: withGen(['GP9 - Golden Palace.duf'], true) }), FRAMES, '2.0')
    expect(poses?.find((pose) => pose.name === 'BallBD40_l')).toMatchObject({ section: 'JCM', group: 'ball_l' })
    expect(poses?.find((pose) => pose.section === 'PHY')).toEqual({
      frame: 432,
      section: 'PHY',
      group: 'breast_l',
      name: 'BreastOut_l',
    })
  })

  it('leaves a custom section’s own rows out', () => {
    const sections = makeSections()
    sections.GEN.enabled = true
    sections.GEN.mode = 'custom'
    sections.GEN.groups = [{ ...fbmGroup(), id: 'gen' }]
    const poses = presetPoses(makeCharacter({ sections }), FRAMES, '2.0')
    expect(poses?.some((pose) => pose.section === 'GEN')).toBe(false)
  })

  it('is null, not empty, where no validated template applies', () => {
    expect(presetPoses(makeCharacter({ genesis: 'G8' }), FRAMES, '2.0')).toBeNull()
    expect(presetPoses(makeCharacter(), { ...FRAMES, base: 330 }, '2.0')).toBeNull()
  })
})

describe('toPoseAssetCsv — G8.1 template (pre-2.0 / CTL era)', () => {
  const G81_FRAMES = { base: 188, gp: 0, dk: 0, phys: 0 }

  it('splices the ground-truth template; custom frames continue at 188', () => {
    const file = toPoseAssetCsv(makeCharacter({ genesis: 'G8.1' }), G81_FRAMES, '')
    expect(file.experimental).toBeUndefined()
    const lines = file.content.trimEnd().split('\n')
    expect(lines[0]).toBe('RET,0,RestPose')
    expect(lines).toContain('JCM,99,HeadBB30')
    expect(lines).toContain('FAC,187,TongueTwistLeft')
    expect(lines).toContain('FBM,188,BodyTone,')
    // Pre-2.0 nodes read CTL control rows — CURVE would import broken there.
    expect(lines).toContain('CTL,facWrinkle44_mat')
    expect(file.content).not.toContain('CURVEGROUP')
  })

  it('emits the template under ANY active era (G8.1 targets the pre-2.0 HDA)', () => {
    const character = makeCharacter({ genesis: 'G8.1' })
    const file = toPoseAssetCsv(character, G81_FRAMES, '2.0')
    expect(file.experimental).toBeUndefined()
    expect(file.content).toContain('CTL,facWrinkle44_mat')
  })

  it('stays experimental on an unexpected base length', () => {
    const character = makeCharacter({ genesis: 'G8.1' })
    expect(toPoseAssetCsv(character, { ...G81_FRAMES, base: 190 }, '').experimental).toBe(true)
  })

  it('G9 on the pre-2.0 era is experimental too (its template carries CURVE rows)', () => {
    expect(toPoseAssetCsv(makeCharacter(), FRAMES, '').experimental).toBe(true)
  })
})

describe('wrong-scene guard (dthSceneLinkError)', () => {
  const SCENES = {
    scenePath: 'D:\\DTH Projects\\Demo\\Kira\\daz3d\\KiraDefault_G9_GP.duf',
    extraScenes: ['D:\\DTH Projects\\Demo\\Kira\\daz3d\\KiraBeach_G9_GP.duf'],
  }
  const SCAN_OPTS = { dimManifestPath: '', outputDir: 'C:/out', dazLibraryFolder: '' }

  it('every per-character script embeds the guard with NORMALIZED linked scenes', () => {
    const character = makeCharacter(SCENES)
    const scripts = [
      toCharacterScriptDsa(character, {}, FRAMES).content,
      toExportScriptDsa(makeCharacter({ ...SCENES, exportPath: 'X:/exports' }), FRAMES).content,
      toGroomExportScriptDsa(makeCharacter({ ...SCENES, exportPath: 'X:/exports' })).content,
      toScanProductsScriptDsa(character, SCAN_OPTS).content,
    ]
    for (const content of scripts) {
      // The keys match the runtime comparison: '/'-separated + lowercased.
      expect(content).toContain('"d:/dth projects/demo/kira/daz3d/kiradefault_g9_gp.duf"')
      expect(content).toContain('"d:/dth projects/demo/kira/daz3d/kirabeach_g9_gp.duf"')
      // The guard is CONSULTED, not just defined — the abort branch exists.
      expect(content).toContain('dthSceneLinkErr = dthSceneLinkError()')
      expect(content).toContain('MessageBox.critical(dthSceneLinkErr')
    }
  })

  it('the ROM script logs the aborted run so the studio reports it', () => {
    const content = toCharacterScriptDsa(makeCharacter(SCENES), {}, FRAMES).content
    expect(content).toContain('dthWriteFailureLog(dthSceneLinkErr)')
    // The guard aborts BEFORE the build: its branch precedes the runtime call.
    expect(content.indexOf('dthSceneLinkErr = dthSceneLinkError()')).toBeLessThan(
      content.indexOf('ApplyDTHCharacter(dthCharacterConfig)'),
    )
  })

  it('a definition without linked scenes cannot validate — the guard passes', () => {
    // Legacy/sceneless definitions: an empty list makes dthSceneLinkError()
    // return '' unconditionally, so the script still runs everywhere.
    const content = toCharacterScriptDsa(makeCharacter(), {}, FRAMES).content
    expect(content).toContain('var dthLinkedScenes = []')
    expect(content).toContain('if (dthLinkedScenes.length == 0) return ""')
  })
})

describe('hair is its own script — only the bulk carriers inline the pass (schema v38)', () => {
  // Forward-slash paths on purpose (the normalization is covered elsewhere).
  const HAIR_SCENE = {
    scenePath: 'D:/P/Kira/daz3d/Kira.duf',
    // A full (parsed-shape) record — `rom: {}` is required by the OUTPUT type
    // even though zod would default it on parse.
    sceneOverrides: [
      { scenePath: 'D:/P/Kira/daz3d/Kira.duf', rom: {}, hair: [{ nodeLabel: 'CHT Sevenly Hair' }] },
    ],
  }

  it('no visible script inlines the pass — Export_Hair_ carries it alone', () => {
    // The `exportHairAssets` toggle is gone: hair is ALWAYS a separate script,
    // so neither visible carrier appends the pass behind its own work.
    const character = makeCharacter({ ...HAIR_SCENE, exportPath: 'X:/exports' })
    expect(toCharacterScriptDsa(character, {}, FRAMES).content).not.toContain(
      'doExportAlembicGroomPoses',
    )
    expect(toExportScriptDsa(character, FRAMES).content).not.toContain(
      'doExportAlembicGroomPoses',
    )
    // …and the standalone groom script is generated for exactly this character.
    expect(toGroomExportScriptDsa(character).content).toContain('doExportAlembicGroomPoses')
    expect(generateAll(character, {}, FRAMES).map((f) => f.fileName)).toContain(
      'Export_Hair_ElectraG9_G9.dsa',
    )
  })

  it('the hidden bulk carriers still do the whole job in one pass', () => {
    const character = makeCharacter({ ...HAIR_SCENE, exportPath: 'X:/exports' })
    const bulk = toBulkRomExportScriptDsa(character, {}, FRAMES).content
    expect(bulk).toContain('doExportAlembicGroomPoses(dthExportDir, dthHairName, false)')
    // Its OWN figure resolution — the block also runs where dthFig doesn't exist.
    expect(bulk).toContain('var dthHairFig = Scene.getPrimarySelection()')
    // After the main export call, inside the same script.
    expect(bulk.indexOf('dthExportAction.doExport(')).toBeLessThan(
      bulk.indexOf('doExportAlembicGroomPoses'),
    )
    expect(toBulkExportOnlyScriptDsa(character, FRAMES).content).toContain(
      'doExportAlembicGroomPoses',
    )
  })

  it('no hair lists → no groom script and no pass anywhere', () => {
    const character = makeCharacter({ exportPath: 'X:/exports' })
    expect(toBulkRomExportScriptDsa(character, {}, FRAMES).content).not.toContain(
      'doExportAlembicGroomPoses',
    )
    expect(generateAll(character, {}, FRAMES).map((f) => f.fileName)).not.toContain(
      'Export_Hair_ElectraG9_G9.dsa',
    )
  })
})

describe('per-scene "Export hair items" switch — the hair pass gate (schema v37)', () => {
  // Primary + one extra scene, BOTH with hair — the gate map must answer for
  // each scene on its own (the script serves every linked scene at run time).
  // Asserted on the BULK carrier: since v38 that is the only script that
  // inlines the hair pass, so it is the only one carrying the gate.
  const TWO_HAIR_SCENES = {
    scenePath: 'D:/P/Kira/daz3d/primary/Kira.duf',
    extraScenes: ['D:/P/Kira/daz3d/beach/Beach.duf'],
    exportPath: 'X:/exports',
    sceneOverrides: [
      {
        scenePath: 'D:/P/Kira/daz3d/primary/Kira.duf',
        rom: {},
        hair: [{ nodeLabel: 'CHT Sevenly Hair' }],
      },
      {
        scenePath: 'D:/P/Kira/daz3d/beach/Beach.duf',
        rom: {},
        hair: [{ nodeLabel: 'Summer Updo' }],
      },
    ],
  } satisfies Partial<Character>

  it('defaults: primary ON, extra OFF — and the runtime gate wraps the pass', () => {
    const content = toBulkRomExportScriptDsa(makeCharacter(TWO_HAIR_SCENES), {}, FRAMES).content
    expect(content).toContain(
      'var dthHairExportByScene = {"d:/p/kira/daz3d/primary/kira.duf":true,"d:/p/kira/daz3d/beach/beach.duf":false};',
    )
    expect(content).toContain(
      'var dthHairExportOn = dthHairExportByScene[dthGroomScene] === true;',
    )
    expect(content).toContain('if (!dthHairExportOn) {')
    expect(content).toContain('Hair export is switched off for this scene - skipped.')
  })

  it('a stored choice flips the map entry, both ways', () => {
    const character = makeCharacter({
      ...TWO_HAIR_SCENES,
      sceneOverrides: TWO_HAIR_SCENES.sceneOverrides.map((record) => ({
        ...record,
        exportHair: record.scenePath.includes('beach'),
      })),
    })
    expect(toBulkRomExportScriptDsa(character, {}, FRAMES).content).toContain(
      'var dthHairExportByScene = {"d:/p/kira/daz3d/primary/kira.duf":false,"d:/p/kira/daz3d/beach/beach.duf":true};',
    )
  })

  it('the visible scripts carry neither the gate nor the pass', () => {
    // Hair left them entirely in v38: no pass to gate, so no gate either.
    for (const content of [
      toCharacterScriptDsa(makeCharacter(TWO_HAIR_SCENES), {}, FRAMES).content,
      toExportScriptDsa(makeCharacter(TWO_HAIR_SCENES), FRAMES).content,
    ]) {
      expect(content).not.toContain('dthHairExportByScene')
      expect(content).not.toContain('doExportAlembicGroomPoses')
    }
  })

  it('the standalone Export_Hair script is NOT gated — the manual escape hatch stays', () => {
    const content = toGroomExportScriptDsa(makeCharacter(TWO_HAIR_SCENES)).content
    expect(content).toContain('doExportAlembicGroomPoses')
    expect(content).not.toContain('dthHairExport')
  })

  it('the hide bracket ignores the switch — hair stays out of the main export either way', () => {
    // Every scene keeps its labels in the groom map even with export off
    // everywhere: the bracket must still hide them around dthRunExport().
    const off = makeCharacter({
      ...TWO_HAIR_SCENES,
      sceneOverrides: TWO_HAIR_SCENES.sceneOverrides.map((record) => ({
        ...record,
        exportHair: false,
      })),
    })
    const content = toBulkRomExportScriptDsa(off, {}, FRAMES).content
    expect(content).toContain('"d:/p/kira/daz3d/primary/kira.duf":["CHT Sevenly Hair"]')
    expect(content).toContain('"d:/p/kira/daz3d/beach/beach.duf":["Summer Updo"]')
    expect(content).toContain('dthGroomHideTree(dthGroomNodes[dthGd])')
  })
})
