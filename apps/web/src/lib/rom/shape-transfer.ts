import { z } from 'zod'

import { dazJson } from '@dth/rom'

import common from './shape-common.dsa?raw'
import source from './shape-transfer.dsa?raw'

/**
 * One **Shape Transfer** run, the pure half: the script the studio starts Daz
 * Studio with, and the result file that script keeps rewriting. The other half
 * is `shape-transfer.dsa`; the field names below are read and written there.
 */

/** Where Daz files the new morphs: `Morphs/<vendor>/<product>/` of Genesis 9. */
export const TRANSFER_VENDOR = 'DTH Character Studio'
export const TRANSFER_PRODUCT = 'Shape Transfer'

export interface ShapeTransferJob {
  runId: string
  resultPath: string
  scenePath: string
  /** The Daz library the morphs are saved into. */
  libraryDir: string
  /** The morphs become "<name> Body" and "<name> Head". */
  morphName: string
  headMorph: boolean
  /** Zeroed on the source figure first, by exact dial name (see transfer-plan.ts). */
  resetDials: Array<string>
}

/** One of the shape scripts with the shared part and this run's job filled in. */
export function shapeScript(template: string, placeholder: string, job: object): string {
  const literal = dazJson(job).replace(
    /[\u0080-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
  // Replacer functions: a `$` in a path would be a replacement pattern.
  return template.replace('// __DTH_SHAPE_COMMON__', () => common).replace(placeholder, () => literal)
}

/** The self-contained script for one run. */
export function shapeTransferScript(job: ShapeTransferJob): string {
  return shapeScript(source, '__DTH_SHAPE_TRANSFER_JOB__', {
    ...job,
    vendor: TRANSFER_VENDOR,
    product: TRANSFER_PRODUCT,
  })
}

/** The names a transfer saves its morphs under. */
export function transferMorphNames(morphName: string, headMorph: boolean): Array<string> {
  return [`${morphName} Body`, ...(headMorph ? [`${morphName} Head`] : [])]
}

export function transferMorphPath(libraryDir: string, name: string): string {
  return `${libraryDir}/data/Daz 3D/Genesis 9/Base/Morphs/${TRANSFER_VENDOR}/${TRANSFER_PRODUCT}/${name}.dsf`
}

/** Why a morph name can't be used, or '' when it can. It becomes a file name. */
export function morphNameProblem(name: string): string {
  if (name.trim() === '') return 'Enter a name.'
  if (/[\\/:*?"<>|]/.test(name)) return 'A name can’t contain \\ / : * ? " < > |'
  return ''
}

/** What a finished transfer leaves behind, kept with the shape so that it can be
 *  applied at any later time. */
export const shapeTransferSchema = z.object({
  /** When it finished, as an ISO date. */
  at: z.string(),
  morphs: z.array(z.object({ kind: z.enum(['body', 'head']), name: z.string(), file: z.string() })),
  /** The reset dials as they stood on the source figure, before they were zeroed. */
  resetDials: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      value: z.number(),
      /** The Genesis 9 dial that takes the value. Absent on a transfer made
       *  before the dials were matched: the measured table applies then. */
      target: z
        .object({ name: z.string(), label: z.string().optional(), factor: z.number() })
        .nullable()
        .optional(),
    }),
  ),
  /** Set by the utility on the Genesis 9 figure itself, not part of the morph. */
  proportionHeight: z.number(),
})
export type ShapeTransfer = z.infer<typeof shapeTransferSchema>

/** The transfer's name: its body morph's, which every transfer has. */
export const transferName = (transfer: Pick<ShapeTransfer, 'morphs'>) =>
  transfer.morphs[0]?.name ?? ''

/** `transfers` with a new one in front. One of the same name goes: its morph
 *  file was replaced, and on Windows a name in another case is the same file. */
export function withTransfer(
  transfers: ReadonlyArray<ShapeTransfer>,
  added: ShapeTransfer,
): Array<ShapeTransfer> {
  const key = transferName(added).toLowerCase()
  return [added, ...transfers.filter((t) => transferName(t).toLowerCase() !== key)]
}

export const transferResultSchema = shapeTransferSchema.omit({ at: true }).extend({
  runId: z.string(),
  stage: z.enum(['preparing', 'waiting', 'saving', 'done', 'failed']),
  error: z.string(),
  /** Reset dials something else still holds away from zero. */
  drivenDials: z.array(z.string()),
  /** Pose and expression dials that had to be zeroed too. */
  poseDials: z.array(z.string()),
  /** The figure or a bone was rotated or moved. */
  posed: z.boolean(),
})
export type TransferResult = z.infer<typeof transferResultSchema>
export type TransferStage = TransferResult['stage']

/** This run's result, or null for a missing, half-written or foreign file. */
export function parseRunResult<T extends { runId: string }>(
  schema: z.ZodType<T>,
  text: string,
  runId: string,
): T | null {
  try {
    const result = schema.parse(JSON.parse(text))
    return result.runId === runId ? result : null
  } catch {
    return null
  }
}
