import { z } from 'zod'

import source from './apply-shape.dsa?raw'
import { shapeScript } from './shape-transfer.ts'

import type { Gender } from '@dth/rom'
import type { ShapeTransfer } from './shape-transfer.ts'

/**
 * **Apply shape**, the pure half: what a transferred shape means on Genesis 9,
 * and the script that puts it on one scene (`apply-shape.dsa`).
 */

/** One reset dial of the shape, and the Genesis 9 dial that takes its value. */
export interface AppliedDial {
  label: string
  /** The value it had on the Genesis 8 / 8.1 figure. */
  source: number
  /** Null when Genesis 9 has no such dial. */
  target: { name: string; value: number; factor: number } | null
}

/**
 * Genesis 8 / 8.1 dial → Genesis 9 dial. The factors are measured on the stock
 * figures (DS 6.26): the same dial moves Genesis 9 further. The chest and navel
 * dials do the opposite, about half as far, but by a different shape, so their
 * value is passed on as it is. "SS …" is the product Shape Shift for Genesis 9.
 */
const GENESIS_9_DIALS: Record<string, { name: string | Record<Gender, string>; factor?: number }> = {
  'Thigh Length': { name: 'SS_body_bs_Thigh Length' },
  'Shin Length': { name: 'SS_body_bs_Shin Length' },
  'Pelvic Length': { name: 'SS_body_bs_Pelvic Length' },
  PBMLegsLength: { name: 'body_bs_ProportionLegsLength', factor: 0.83 },
  PBMTorsoLength: { name: 'body_bs_ProportionTorsoLength', factor: 0.71 },
  'pCTRLBreastsUp-Down': { name: 'body_ctrl_BreastsUp-Down' },
  'pCTRLlBreastUp-Down': { name: 'body_ctrl_lBreastUp-Down' },
  'pCTRLrBreastUp-Down': { name: 'body_ctrl_rBreastUp-Down' },
  PBMBreastsCleavage: { name: 'body_bs_BreastsCleavage' },
  FBMVoluptuous: { name: 'body_bs_BodyVoluptuous' },
  PBMNavelSize: { name: 'body_bs_NavelSize_HD3' },
  PBMAreolaeDiameter: {
    name: {
      female: 'body_bs_NipplesAreolaeDiameterFeminine',
      male: 'body_bs_NipplesAreolaeDiameterMasculine',
    },
  },
}

export function appliedDials(
  transfer: Pick<ShapeTransfer, 'resetDials'>,
  gender: Gender): Array<AppliedDial> {
  return transfer.resetDials.map(({ name, label, value }) => {
    const dial = Object.hasOwn(GENESIS_9_DIALS, name) ? GENESIS_9_DIALS[name] : null
    if (!dial) return { label, source: value, target: null }
    const factor = dial.factor ?? 1
    return {
      label,
      source: value,
      target: {
        name: typeof dial.name === 'string' ? dial.name : dial.name[gender],
        value: value * factor,
        factor,
      },
    }
  })
}

interface DialValue {
  name: string
  value: number
}

export interface ApplyShapeJob {
  runId: string
  resultPath: string
  scenePath: string
  /** The morphs and the height that came with them; the rigging is fitted to these. */
  shape: Array<DialValue>
  /** The reset dials, set after that. */
  dials: Array<DialValue>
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
  return shapeScript(source, '__DTH_APPLY_SHAPE_JOB__', job)
}

export const applyResultSchema = z.object({
  runId: z.string(),
  stage: z.enum(['preparing', 'done', 'failed']),
  error: z.string(),
  /** Internal names of dials the Genesis 9 in the scene doesn't have. */
  missingDials: z.array(z.string()),
  /** Shapes the figure already had. They stay on and add up. */
  otherShapes: z.array(z.object({ label: z.string(), value: z.number() })),
})
export type ApplyResult = z.infer<typeof applyResultSchema>
