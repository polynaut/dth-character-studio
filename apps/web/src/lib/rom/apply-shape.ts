import { z } from 'zod'

import source from './apply-shape.dsa?raw'
// The geograft lookup the Genesis index build uses (scored glob, Smart preset
// first, never another generation's version). Only functions at its top level,
// so the whole file inlines safely.
import graftPicker from './runtime/DthScanMorphs.dsa?raw'
import { shapeScript } from './shape-transfer.ts'

import type { Gender } from '@dth/rom'
import type { ShapeTransfer } from './shape-transfer.ts'

/**
 * **Apply shape**, the pure half: what a transferred shape means on Genesis 9,
 * and the script that puts it on one scene (`apply-shape.dsa`).
 */

export interface Genesis9Dial {
  name: string
  factor: number
  /** Its label, where that isn't the Genesis 8 one. */
  label?: string
}

/** One reset dial of the shape, and the Genesis 9 dial that takes its value. */
export interface AppliedDial {
  label: string
  /** The value it had on the Genesis 8 / 8.1 figure. */
  source: number
  /** Null when Genesis 9 has no such dial. */
  target: (Genesis9Dial & { value: number }) | null
}

const same = (dial: Genesis9Dial): Record<Gender, Genesis9Dial> => ({ female: dial, male: dial })

const AREOLAE_DIAMETER = {
  name: 'body_bs_NipplesAreolaeDiameterFeminine',
  label: 'Nipples Areolae Diameter',
}
const AREOLAE_DEPTH = {
  name: 'body_bs_NipplesAreolaeDepthFeminine',
  label: 'Nipples Areolae Depth',
}

/**
 * Genesis 8 / 8.1 dial → Genesis 9 dial. Every factor is measured (DS 6.26): the
 * lengths on the stock figures, the rest by converting each dial on its own with
 * Daz's Shape Transfer and fitting the Genesis 9 morphs to the result. A dial that
 * is missing here has no Genesis 9 morph of a similar shape. "SS …" is the product
 * Shape Shift for Genesis 9. The method is in `.ai/gotchas-daz.md`.
 */
const GENESIS_9_DIALS: Record<string, Partial<Record<Gender, Genesis9Dial>>> = {
  'Thigh Length': same({ name: 'SS_body_bs_Thigh Length', factor: 1 }),
  'Shin Length': same({ name: 'SS_body_bs_Shin Length', factor: 1 }),
  'Pelvic Length': same({ name: 'SS_body_bs_Pelvic Length', factor: 1 }),
  PBMLegsLength: same({ name: 'body_bs_ProportionLegsLength', factor: 0.83 }),
  PBMTorsoLength: same({ name: 'body_bs_ProportionTorsoLength', factor: 0.71 }),
  'pCTRLBreastsUp-Down': same({ name: 'body_ctrl_BreastsUp-Down', factor: 2 }),
  'pCTRLlBreastUp-Down': same({ name: 'body_ctrl_lBreastUp-Down', factor: 2 }),
  'pCTRLrBreastUp-Down': same({ name: 'body_ctrl_rBreastUp-Down', factor: 2 }),
  PBMBreastsSize: same({ name: 'body_bs_BreastsLarge', label: 'Breasts Large', factor: 0.9 }),
  PBMBreastsCleavage: same({ name: 'body_bs_BreastsCleavage', factor: 1.6 }),
  FBMVoluptuous: same({ name: 'body_bs_BodyVoluptuous', factor: 1.6 }),
  PBMNavelSize: same({ name: 'body_bs_NavelSize_HD3', factor: 0.93 }),
  PBMNavelDepth: same({ name: 'body_bs_NavelDepth_HD3', factor: 0.82 }),
  PBMAreolaeDiameter: {
    female: { ...AREOLAE_DIAMETER, factor: 0.73 },
    male: { ...AREOLAE_DIAMETER, name: 'body_bs_NipplesAreolaeDiameterMasculine', factor: 1.31 },
  },
  PBMAreolaeDepth: {
    female: { ...AREOLAE_DEPTH, factor: 0.32 },
    male: { ...AREOLAE_DEPTH, name: 'body_bs_NipplesAreolaeDepthMasculine', factor: 0.81 },
  },
  PBMAreolaePerk: { female: { ...AREOLAE_DEPTH, factor: 0.93 } },
  // The product Breast Control, Genesis 8 Female only.
  'Areola Size': { female: { ...AREOLAE_DIAMETER, factor: 0.43 } },
  'Areola Depth': { female: { ...AREOLAE_DEPTH, factor: 0.6 } },
}

/** The measured Genesis 9 counterpart of a Genesis 8 / 8.1 dial, if it has one. */
export function measuredGenesis9Dial(name: string, gender: Gender): Genesis9Dial | undefined {
  return Object.hasOwn(GENESIS_9_DIALS, name) ? GENESIS_9_DIALS[name][gender] : undefined
}

export function appliedDials(
  transfer: Pick<ShapeTransfer, 'resetDials'>,
  gender: Gender,
): Array<AppliedDial> {
  return transfer.resetDials.map(({ name, label, value, target }) => {
    // A transfer since the dials are matched says where each one went; an
    // older one only had the measured table.
    const dial = target === undefined ? measuredGenesis9Dial(name, gender) : (target ?? undefined)
    return { label, source: value, target: dial ? { ...dial, value: value * dial.factor } : null }
  })
}

/** What to set, one entry per Genesis 9 dial: values for the same one add up. */
export function dialValues(dials: ReadonlyArray<AppliedDial>): Array<DialValue> {
  const values = new Map<string, number>()
  for (const { target } of dials)
    if (target) values.set(target.name, (values.get(target.name) ?? 0) + target.value)
  return Array.from(values, ([name, value]) => ({ name, value }))
}

interface DialValue {
  name: string
  value: number
}

/** The genital geograft a fresh Genesis 9 of each gender can get, by the name
 *  the runtime's plan (`dthGenesisBuildPlan`) gives it. */
export const GENITALIA_GRAFT: Record<Gender, 'Golden Palace' | 'Dicktator'> = {
  female: 'Golden Palace',
  male: 'Dicktator',
}

export interface ApplyShapeJob {
  runId: string
  resultPath: string
  /** The Genesis 9 scene to open; '' loads a fresh Genesis 9 into a new scene. */
  scenePath: string
  /** The morphs and the height that came with them; the rigging is fitted to these. */
  shape: Array<DialValue>
  /** The reset dials, set after that. */
  dials: Array<DialValue>
  /** A {@link GENITALIA_GRAFT} to fit onto the figure last, or ''. */
  graft: string
}

/** The dials that make up the transferred shape itself. */
export function shapeDials(
  transfer: Pick<ShapeTransfer, 'morphs' | 'proportionHeight'>,
): Array<DialValue> {
  return [
    ...transfer.morphs.map(({ name }) => ({ name, value: 1 })),
    { name: 'body_bs_ProportionHeight', value: transfer.proportionHeight },
  ]
}

/** The self-contained script for one run. */
export function applyShapeScript(job: ApplyShapeJob): string {
  return shapeScript(
    source.replace('// __DTH_GRAFT_PICKER__', () => graftPicker),
    '__DTH_APPLY_SHAPE_JOB__',
    job,
  )
}

export const applyResultSchema = z.object({
  runId: z.string(),
  stage: z.enum(['preparing', 'done', 'failed']),
  error: z.string(),
  /** Internal names of dials the Genesis 9 in the scene doesn't have. */
  missingDials: z.array(z.string()),
  /** Shapes the figure already had. They stay on and add up. */
  otherShapes: z.array(z.object({ label: z.string(), value: z.number() })),
  /** File name of the geograft that was fitted, '' when none was asked for. */
  graft: z.string().default(''),
  /** Why the asked-for geograft is not on the figure; the shape is on it anyway. */
  graftProblem: z.string().default(''),
})
export type ApplyResult = z.infer<typeof applyResultSchema>
