import { genesisFromFigureNode } from '@dth/rom'

import type { SceneWearables } from '#/lib/rom/api.ts'
import type { ShapeInfo } from '#/lib/rom/storage.ts'

/**
 * What makes a Daz scene usable as a **shape** asset: exactly one character, on
 * Genesis 8 or 8.1, whose gender the figure id gives away.
 *
 * Pure, and read by BOTH sides: the add form shows the reason as soon as a scene
 * is picked, and `createAsset` refuses the same scene for the same reason.
 */
export type ShapeCheck = { ok: true; shape: ShapeInfo } | { ok: false; reason: string }

export function shapeFromScan(scan: SceneWearables): ShapeCheck {
  // An unreadable scene is refused rather than filed without its generation and
  // gender: those two are what a shape is picked by.
  if (scan.error !== '') {
    return { ok: false, reason: `The scene could not be read: ${scan.error}` }
  }
  const [figure, ...others] = scan.figures
  if (!figure) return { ok: false, reason: 'No Genesis character found in this scene.' }
  if (others.length > 0) {
    return {
      ok: false,
      reason: `This scene holds ${scan.figures.length} characters. A shape needs exactly one.`,
    }
  }
  const detected = genesisFromFigureNode(figure.id)
  if (!detected) {
    return { ok: false, reason: `“${figure.label}” is not a figure the studio knows.` }
  }
  const { genesis, gender } = detected
  if (genesis !== 'G8' && genesis !== 'G8.1') {
    return {
      ok: false,
      reason: `This is a ${genesisName(genesis)} character. A shape has to be Genesis 8 or 8.1.`,
    }
  }
  if (!gender) {
    return { ok: false, reason: `“${figure.label}” does not say whether it is female or male.` }
  }
  return { ok: true, shape: { genesis, gender } }
}

/** "G8.1" → "Genesis 8.1". */
function genesisName(genesis: string): string {
  return genesis.replace(/^G/, 'Genesis ')
}

/** The line a shape is recognised by, e.g. "Genesis 8.1 · Female". */
export function shapeLabel({ genesis, gender }: ShapeInfo): string {
  return `${genesisName(genesis)} · ${gender === 'female' ? 'Female' : 'Male'}`
}
